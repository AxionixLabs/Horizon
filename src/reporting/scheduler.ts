import { Queue, Worker } from "bullmq";
import { setTimeout as delay } from "node:timers/promises";
import type { NotificationQueueConfig } from "../config.js";
import type { DomainEvent } from "../events/types.js";
import type { QaDigest } from "./digest.js";
import type { QaReportJob } from "./service.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import { PLATFORM_NAMESPACE } from "../branding.js";

export const QA_REPORT_SCHEDULE = { pattern: "0 30 17 * * *", tz: "Asia/Shanghai" };
const SCHEDULER_ID = "astra-qa-app-daily";

export interface QaSchedulerStatus {
  state: "starting" | "retrying" | "running" | "degraded" | "stopping" | "stopped";
  error?: string;
}

export interface QaReportScheduler {
  status(): Promise<QaSchedulerStatus>;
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
export function startQaReportScheduler(
  config: NotificationQueueConfig,
  process: (job: QaReportJob) => Promise<string>,
  clients = { Queue, Worker },
  now: () => Date = () => new Date(),
  profile: "app" | "web" = "app",
): QaReportScheduler {
  const lifetime = new AbortController();
  let state: QaSchedulerStatus["state"] = "starting";
  let started = false;
  let closing: Promise<void> | undefined;
  const name = `${config.name}-qa-reports${profile === "web" ? "-web" : ""}`;
  const queue = new clients.Queue<{ event?: DomainEvent<QaDigest>; scheduledAt?: number }>(name, {
    prefix: PLATFORM_NAMESPACE, connection: { url: config.redisUrl, maxRetriesPerRequest: 1, enableOfflineQueue: false },
  });
  const worker = new clients.Worker<{ event?: DomainEvent<QaDigest>; scheduledAt?: number }, string>(name, (job) => process({
    scheduledAt: job.data.scheduledAt ?? job.opts.prevMillis ?? Number.NaN, attemptsMade: job.attemptsMade,
    maxAttempts: job.opts.attempts ?? 3, event: job.data.event,
    save: (event) => job.updateData({ ...job.data, event }),
  }), { prefix: PLATFORM_NAMESPACE, connection: { url: config.redisUrl, maxRetriesPerRequest: null }, concurrency: 1, autorun: false });
  const logError = (error: Error) => console.error(JSON.stringify({ event: "qa-report.scheduler.error", error: error.message }));
  queue.on("error", logError);
  worker.on("error", logError);
  worker.on("failed", (job, error) => console.error(JSON.stringify({ event: "qa-report.failed", jobId: job?.id,
    attemptsMade: job?.attemptsMade, error: error.message })));
  worker.on("completed", (job, result) => console.info(JSON.stringify({ event: "qa-report.completed", jobId: job.id, result })));
  async function registerSchedule(): Promise<void> {
    await queue.upsertJobScheduler(profile === "app" ? SCHEDULER_ID : "astra-qa-web-daily", QA_REPORT_SCHEDULE, {
      name: "qa-digest", data: {}, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 } },
    });
    if (lifetime.signal.aborted) return;
    // A deployment after 17:30 can still deliver today's report, once, until 19:30.
    const current = now();
    const date = shanghaiDateTime(current).slice(0, 10);
    const due = Date.parse(`${date}T17:30:00+08:00`);
    if (current.getTime() >= due && current.getTime() < due + 2 * 60 * 60 * 1000) {
      await queue.add("qa-digest-catchup", { scheduledAt: due }, {
        jobId: `qa-${profile}-${date}`, attempts: 3, backoff: { type: "exponential", delay: 60_000 },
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
        if (!lifetime.signal.aborted) throw new Error("QA report worker stopped unexpectedly");
      } catch (error) {
        if (lifetime.signal.aborted) return;
        state = "retrying";
        logError(error instanceof Error ? error : new Error("QA report scheduler unavailable"));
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
          : { state: "degraded", error: "Report queue is paused or has no active worker" };
      } catch {
        return lifetime.signal.aborted ? { state } : { state: "degraded", error: "Report queue is unavailable" };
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
