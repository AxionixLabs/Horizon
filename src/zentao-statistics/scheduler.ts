import { Queue, Worker } from "bullmq";
import { setTimeout as delay } from "node:timers/promises";
import type { NotificationQueueConfig } from "../config.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import { PLATFORM_NAMESPACE } from "../branding.js";

export const ZENTAO_STATISTICS_SCHEDULE = { pattern: "0 0 17 * * *", tz: "Asia/Shanghai" };
const SCHEDULER_ID = "zentao-statistics-daily";

export interface StatisticsSchedulerStatus {
  state: "starting" | "retrying" | "running" | "degraded" | "stopping" | "stopped";
  error?: string;
}

export interface StatisticsScheduler {
  status(): Promise<StatisticsSchedulerStatus>;
  close(): Promise<void>;
}

/** Cancel a wait without leaving abort listeners or unhandled operation rejections. */
function interruptible<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    operation.then(
      (value) => { signal.removeEventListener("abort", abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener("abort", abort); reject(error); },
    );
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

/** Own the background connection, registration retry and worker lifecycle without delaying HTTP startup. */
export function startStatisticsScheduler(
  config: NotificationQueueConfig,
  process: (scheduledAt: number) => Promise<string>,
  clients = { Queue, Worker },
  now: () => Date = () => new Date(),
): StatisticsScheduler {
  const lifetime = new AbortController();
  let state: StatisticsSchedulerStatus["state"] = "starting";
  let started = false;
  let closing: Promise<void> | undefined;
  const name = `${config.name}-zentao-statistics`;
  const queue = new clients.Queue<{ scheduledAt?: number }>(name, {
    prefix: PLATFORM_NAMESPACE, connection: { url: config.redisUrl, maxRetriesPerRequest: 1, enableOfflineQueue: false },
  });
  const worker = new clients.Worker<{ scheduledAt?: number }, string>(name,
    job => process(job.data.scheduledAt ?? job.opts.prevMillis ?? Number.NaN),
    { prefix: PLATFORM_NAMESPACE, connection: { url: config.redisUrl, maxRetriesPerRequest: null }, concurrency: 1, autorun: false });
  const logError = (_error: unknown) => console.error(JSON.stringify({ event: "zentao-statistics.scheduler.error", error: "Statistics scheduler unavailable" }));
  queue.on("error", logError);
  worker.on("error", logError);
  worker.on("failed", (job) => console.error(JSON.stringify({ event: "zentao-statistics.failed", jobId: job?.id,
    attemptsMade: job?.attemptsMade, error: "Statistics job failed; check the statistics status" })));
  worker.on("completed", (job, result) => console.info(JSON.stringify({ event: "zentao-statistics.completed", jobId: job.id, result })));
  async function registerSchedule(): Promise<void> {
    await queue.upsertJobScheduler(SCHEDULER_ID, ZENTAO_STATISTICS_SCHEDULE, {
      name: "zentao-statistics", data: {}, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 } },
    });
    if (lifetime.signal.aborted) return;
    // A deployment after 17:00 can still deliver today's report, once, until 19:00.
    const current = now();
    const date = shanghaiDateTime(current).slice(0, 10);
    const due = Date.parse(`${date}T17:00:00+08:00`);
    if (current.getTime() >= due && current.getTime() < due + 2 * 60 * 60 * 1000) {
      await queue.add("zentao-statistics-catchup", { scheduledAt: due }, {
        jobId: `zentao-statistics-${date}`, attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 },
      });
    }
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
        // BullMQ reconnects an active worker itself. Only an exited run loop is restarted here.
        await worker.run();
        if (!lifetime.signal.aborted) throw new Error("ZenTao statistics worker stopped unexpectedly");
      } catch (error) {
        if (lifetime.signal.aborted) return;
        state = "retrying";
        logError(error instanceof Error ? error : new Error("ZenTao statistics scheduler unavailable"));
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
          : { state: "degraded", error: "Statistics queue is paused or has no active worker" };
      } catch {
        return lifetime.signal.aborted ? { state } : { state: "degraded", error: "Statistics queue is unavailable" };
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
