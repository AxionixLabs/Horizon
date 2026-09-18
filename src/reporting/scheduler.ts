import { Queue, Worker } from "bullmq";
import type { NotificationQueueConfig } from "../config.js";
import type { DomainEvent } from "../events/types.js";
import type { QaDigest } from "./digest.js";
import type { QaReportJob } from "./service.js";
import { shanghaiDateTime } from "./calendar.js";

export const QA_REPORT_SCHEDULE = { pattern: "0 30 17 * * *", tz: "Asia/Shanghai" };
const SCHEDULER_ID = "astra-qa-app-daily";

export async function startQaReportScheduler(
  config: NotificationQueueConfig,
  process: (job: QaReportJob) => Promise<string>,
  clients = { Queue, Worker },
  now: () => Date = () => new Date(),
): Promise<() => Promise<void>> {
  const name = `${config.name}-qa-reports`;
  const queue = new clients.Queue<{ event?: DomainEvent<QaDigest>; scheduledAt?: number }>(name, {
    prefix: "relayhub", connection: { url: config.redisUrl, maxRetriesPerRequest: 1, enableOfflineQueue: false },
  });
  const worker = new clients.Worker<{ event?: DomainEvent<QaDigest>; scheduledAt?: number }, string>(name, (job) => process({
    scheduledAt: job.data.scheduledAt ?? job.opts.prevMillis ?? Number.NaN, attemptsMade: job.attemptsMade,
    maxAttempts: job.opts.attempts ?? 3, event: job.data.event,
    save: (event) => job.updateData({ ...job.data, event }),
  }), { prefix: "relayhub", connection: { url: config.redisUrl, maxRetriesPerRequest: null }, concurrency: 1 });
  const logError = (error: Error) => console.error(JSON.stringify({ event: "qa-report.scheduler.error", error: error.message }));
  queue.on("error", logError);
  worker.on("error", logError);
  worker.on("failed", (job, error) => console.error(JSON.stringify({ event: "qa-report.failed", jobId: job?.id,
    attemptsMade: job?.attemptsMade, error: error.message })));
  worker.on("completed", (job, result) => console.info(JSON.stringify({ event: "qa-report.completed", jobId: job.id, result })));
  try {
    await worker.waitUntilReady();
    await queue.upsertJobScheduler(SCHEDULER_ID, QA_REPORT_SCHEDULE, {
      name: "qa-digest", data: {}, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 } },
    });
    // A deployment after 17:30 can still deliver today's report, once, until 19:30.
    const current = now();
    const date = shanghaiDateTime(current).slice(0, 10);
    const due = Date.parse(`${date}T17:30:00+08:00`);
    if (current.getTime() >= due && current.getTime() < due + 2 * 60 * 60 * 1000) {
      await queue.add("qa-digest-catchup", { scheduledAt: due }, {
        jobId: `qa-app-${date}`, attempts: 3, backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 30 * 86_400 },
      });
    }
  } catch (error) {
    await worker.close(true);
    await queue.close();
    throw error;
  }
  return async () => { await worker.close(); await queue.close(); };
}
