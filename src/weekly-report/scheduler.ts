import { Queue, Worker } from "bullmq";
import { setTimeout as delay } from "node:timers/promises";
import type { NotificationQueueConfig } from "../config.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import type { WeeklyReportAutomationResult } from "./service.js";

export const WEEKLY_REPORT_SCHEDULE = { every: 15 * 60 * 1000 };
const SCHEDULER_ID = "weekly-report-automation";

export interface WeeklyReportSchedulerStatus {
  state: "starting" | "retrying" | "running" | "degraded" | "stopping" | "stopped";
  error?: string;
}

export interface WeeklyReportScheduler {
  status(): Promise<WeeklyReportSchedulerStatus>;
  close(): Promise<void>;
}

type WeeklyReportJob = { scheduledAt?: number };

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

/** Own the durable 15-minute poll and its worker lifecycle without blocking HTTP startup. */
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
    job => process({ scheduledAt: job.data.scheduledAt ?? job.opts.prevMillis }),
    { prefix: "relayhub", connection: { url: config.redisUrl, maxRetriesPerRequest: null }, concurrency: 1, autorun: false });
  const logError = (error: Error) => console.error(JSON.stringify({ event: "weekly-report.scheduler.error", error: error.message }));
  queue.on("error", logError);
  worker.on("error", logError);
  worker.on("failed", (job, error) => console.error(JSON.stringify({ event: "weekly-report.failed", jobId: job?.id,
    attemptsMade: job?.attemptsMade, error: error.message })));
  worker.on("completed", (job, result) => console.info(JSON.stringify({ event: "weekly-report.completed", jobId: job.id, result })));

  async function registerSchedule(): Promise<void> {
    await queue.upsertJobScheduler(SCHEDULER_ID, WEEKLY_REPORT_SCHEDULE, {
      name: "weekly-report-check", data: {}, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 },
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
