import { Queue, Worker } from "bullmq";
import type { RepeatOptions } from "bullmq";
import { setTimeout as delay } from "node:timers/promises";
import type { NotificationQueueConfig } from "../config.js";
import { CHINA_CALENDAR, shanghaiDateTime } from "../integrations/work-calendar.js";
import { lastWorkdayOfWeek } from "./period.js";
import type { WeeklyReportAutomationResult } from "./service.js";
import type { WeeklyReportMcpStage } from "./types.js";

export const WEEKLY_REPORT_SCHEDULE = {
  check14: { pattern: "weekly-last-workday 14:00", tz: "Asia/Shanghai" },
  writeback1630: { pattern: "weekly-last-workday 16:30", tz: "Asia/Shanghai" },
} as const;
const LEGACY_SCHEDULER_ID = "weekly-report-automation";
const CHECK_SCHEDULER_ID = "weekly-report-mcp-check";
const WRITEBACK_SCHEDULER_ID = "weekly-report-mcp-writeback";

export interface WeeklyReportSchedulerStatus {
  state: "starting" | "retrying" | "running" | "degraded" | "stopping" | "stopped";
  error?: string;
  nextCheckAt?: string;
  nextWritebackAt?: string;
}

export interface WeeklyReportScheduler {
  status(): Promise<WeeklyReportSchedulerStatus>;
  close(): Promise<void>;
}

export type WeeklyReportJob = { scheduledAt?: number; stage?: WeeklyReportMcpStage };

/** Used by both the producer and Worker when BullMQ schedules the next checkpoint. */
export function weeklyReportRepeatStrategy(millis: number, options: RepeatOptions): number | undefined {
  const time = options.pattern === WEEKLY_REPORT_SCHEDULE.check14.pattern || options.pattern === "0 14 * * *" ? "14:00"
    : options.pattern === WEEKLY_REPORT_SCHEDULE.writeback1630.pattern || options.pattern === "30 16 * * *" ? "16:30" : undefined;
  if (!time) throw new Error("Unsupported weekly report schedule");
  const date = shanghaiDateTime(new Date(millis)).slice(0, 10);
  for (let weeks = 0; weeks < 54; weeks++) {
    const candidate = new Date(Date.parse(`${date}T00:00:00Z`) + weeks * 7 * 86_400_000).toISOString().slice(0, 10);
    // Do not guess a week whose final days are outside the configured calendar.
    const sunday = new Date(Date.parse(`${candidate}T00:00:00Z`)
      + ((7 - new Date(candidate).getUTCDay()) % 7) * 86_400_000).toISOString().slice(0, 10);
    if (!CHINA_CALENDAR.years.includes(Number(sunday.slice(0, 4)))) return undefined;
    const end = lastWorkdayOfWeek(candidate, CHINA_CALENDAR);
    if (!end) continue;
    const next = Date.parse(`${end}T${time}:00+08:00`);
    if (next > millis) return next;
  }
  return undefined;
}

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
    settings: { repeatStrategy: weeklyReportRepeatStrategy },
  });
  const worker = new clients.Worker<WeeklyReportJob, WeeklyReportAutomationResult | string>(name,
    job => {
      const today = shanghaiDateTime(now()).slice(0, 10);
      const scheduledAt = job.data.scheduledAt ?? job.opts.prevMillis;
      if (lastWorkdayOfWeek(today, CHINA_CALENDAR) !== today
        || scheduledAt === undefined || shanghaiDateTime(new Date(scheduledAt)).slice(0, 10) !== today) {
        return Promise.resolve(JSON.stringify({ status: "not_due" }));
      }
      return process({ scheduledAt, stage: job.data.stage });
    },
    { prefix: "relayhub", connection: { url: config.redisUrl, maxRetriesPerRequest: null }, concurrency: 1, autorun: false,
      settings: { repeatStrategy: weeklyReportRepeatStrategy } });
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
    const currentTime = now();
    const local = shanghaiDateTime(currentTime);
    const date = local.slice(0, 10);
    if (lastWorkdayOfWeek(date, CHINA_CALENDAR) !== date || local.slice(11, 16) < "14:00") return;
    const stage = local.slice(11, 16) < "16:30" ? "check_14" : "writeback_1630";
    await queue.add("weekly-report-catchup", { scheduledAt: currentTime.getTime(), stage }, {
      jobId: `weekly-report-catchup-${date}-${stage}`, attempts: 3, backoff: { type: "exponential", delay: 60_000 },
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
        const nextCheck = weeklyReportRepeatStrategy(now().getTime(), WEEKLY_REPORT_SCHEDULE.check14);
        const nextWriteback = weeklyReportRepeatStrategy(now().getTime(), WEEKLY_REPORT_SCHEDULE.writeback1630);
        if (nextCheck === undefined || nextWriteback === undefined) {
          return { state: "degraded", error: "Weekly report work calendar has no future checkpoint; update the calendar" };
        }
        const [paused, workers] = await interruptible(Promise.all([queue.isPaused(), queue.getWorkersCount()]),
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(3_000)]));
        if (lifetime.signal.aborted) return { state };
        return !paused && workers > 0 && worker.isRunning() ? { state: "running",
          nextCheckAt: new Date(nextCheck).toISOString(), nextWritebackAt: new Date(nextWriteback).toISOString() }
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
