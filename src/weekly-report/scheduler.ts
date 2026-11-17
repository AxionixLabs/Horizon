import { Queue, Worker } from "bullmq";
import { setTimeout as delay } from "node:timers/promises";
import type { NotificationQueueConfig } from "../config.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import type { WeeklyReportAutomationResult } from "./service.js";
import type { WeeklyReportMcpStage } from "./types.js";

export const WEEKLY_REPORT_SCHEDULE = {
  check14: { pattern: "0 14 * * *", tz: "Asia/Shanghai" },
  writeback1630: { pattern: "30 16 * * *", tz: "Asia/Shanghai" },
} as const;
const LEGACY_SCHEDULER_ID = "weekly-report-automation";
const CHECK_SCHEDULER_ID = "weekly-report-mcp-check";
const WRITEBACK_SCHEDULER_ID = "weekly-report-mcp-writeback";

export interface WeeklyReportSchedulerStatus {
  state: "starting" | "retrying" | "running" | "degraded" | "stopping" | "stopped";
  error?: string;
}

export interface WeeklyReportScheduler {
  status(): Promise<WeeklyReportSchedulerStatus>;
  close(): Promise<void>;
}

export type WeeklyReportJob = { scheduledAt?: number; stage?: WeeklyReportMcpStage };

function interruptible<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    operation.then(
      value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); },
    );
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

/** Own the two durable weekly checkpoints and their worker lifecycle without blocking HTTP startup. */
export function startWeeklyReportScheduler(
  config: NotificationQueueConfig,
  process: (job: WeeklyReportJob) => Promise<WeeklyReportAutomationResult | string>,
  clients = { Queue, Worker },
  now: () => Date = () => new Date(),
): WeeklyReportScheduler {
  const lifetime = new AbortController();
  let state: WeeklyReportSchedulerStatus["state"] = "starting";
  let started = false;
  let closing: Promise<void> | undefined;
  const name = `${config.name}-weekly-reports`;
  const queue = new clients.Queue<WeeklyReportJob>(name, {
    prefix: "relayhub", connection: { url: config.redisUrl, maxRetriesPerRequest: 1, enableOfflineQueue: false },
  });
  const worker = new clients.Worker<WeeklyReportJob, WeeklyReportAutomationResult | string>(name,
    job => process({ scheduledAt: job.data.scheduledAt ?? job.opts.prevMillis, stage: job.data.stage }),
    { prefix: "relayhub", connection: { url: config.redisUrl, maxRetriesPerRequest: null }, concurrency: 1, autorun: false });
  const logError = (error: Error) => console.error(JSON.stringify({ event: "weekly-report.scheduler.error", error: error.message }));
  queue.on("error", logError);
  worker.on("error", logError);
  worker.on("failed", (job, error) => console.error(JSON.stringify({ event: "weekly-report.failed", jobId: job?.id,
    attemptsMade: job?.attemptsMade, error: error.message })));
  worker.on("completed", (job, result) => console.info(JSON.stringify({ event: "weekly-report.completed", jobId: job.id, result })));

  async function registerSchedule(): Promise<void> {
    const removeJobScheduler = (queue as Queue<WeeklyReportJob>).removeJobScheduler;
    if (typeof removeJobScheduler === "function") await removeJobScheduler.call(queue, LEGACY_SCHEDULER_ID).catch(() => undefined);
    await queue.upsertJobScheduler(CHECK_SCHEDULER_ID, WEEKLY_REPORT_SCHEDULE.check14, {
      name: "weekly-report-mcp-check", data: { stage: "check_14" }, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 } },
    });
    await queue.upsertJobScheduler(WRITEBACK_SCHEDULER_ID, WEEKLY_REPORT_SCHEDULE.writeback1630, {
      name: "weekly-report-mcp-writeback", data: { stage: "writeback_1630" }, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 } },
    });
    if (lifetime.signal.aborted) return;
    const date = shanghaiDateTime(now()).slice(0, 10);
    await queue.add("weekly-report-catchup", { scheduledAt: now().getTime() }, {
      jobId: `weekly-report-check-${date}`, attempts: 3, backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 },
    });
  }

  const background = (async () => {
    let retryMs = 1_000;
    while (!lifetime.signal.aborted) {
      try {
        await interruptible(Promise.all([queue.waitUntilReady(), worker.waitUntilReady()]), lifetime.signal);
        if (lifetime.signal.aborted) return;
        await interruptible(registerSchedule(), lifetime.signal);
        if (lifetime.signal.aborted) return;
        state = "running";
        started = true;
        retryMs = 1_000;
        await worker.run();
        if (!lifetime.signal.aborted) throw new Error("weekly report worker stopped unexpectedly");
      } catch (error) {
        if (lifetime.signal.aborted) return;
        state = "retrying";
        logError(error instanceof Error ? error : new Error("Weekly report scheduler unavailable"));
        await delay(retryMs, undefined, { signal: lifetime.signal }).catch(() => undefined);
        retryMs = Math.min(retryMs * 2, 30_000);
      }
    }
  })();

  return {
    async status() {
      if (state !== "running") return { state,
        ...(state === "retrying" ? { error: "Schedule registration or worker startup failed; retrying" } : {}) };
      try {
        const [paused, workers] = await interruptible(Promise.all([queue.isPaused(), queue.getWorkersCount()]),
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(3_000)]));
        if (lifetime.signal.aborted) return { state };
        return !paused && workers > 0 && worker.isRunning() ? { state: "running" }
          : { state: "degraded", error: "Weekly report queue is paused or has no active worker" };
      } catch {
        return lifetime.signal.aborted ? { state } : { state: "degraded", error: "Weekly report queue is unavailable" };
      }
    },
    close() {
      closing ??= (async () => {
        state = "stopping";
        lifetime.abort();
        try { await worker.close(!started); }
        finally {
          try { await queue.close(); }
          finally { await background; state = "stopped"; }
        }
      })();
      return closing;
    },
  };
}
