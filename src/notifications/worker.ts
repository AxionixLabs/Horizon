import { Worker, type Job } from "bullmq";
import type { NotificationQueueConfig } from "../config.js";
import { NotificationCenter } from "./notification-center.js";
import type { DeliveryResult, NotificationTask } from "./types.js";

export async function processNotificationTask(
  center: NotificationCenter,
  task: NotificationTask,
): Promise<DeliveryResult> {
  const result = await center.deliver(task);
  if (result.status === "failed") throw new Error(result.error ?? "notification delivery failed");
  return result;
}

export function createNotificationWorker(
  config: NotificationQueueConfig,
  center: NotificationCenter,
): Worker<NotificationTask, DeliveryResult> {
  const worker = new Worker<NotificationTask, DeliveryResult>(
    config.name,
    (job) => processNotificationTask(center, job.data),
    {
      connection: { url: config.redisUrl, maxRetriesPerRequest: null },
      prefix: "relayhub",
      concurrency: config.workerConcurrency,
    },
  );
  worker.on("completed", (job: Job<NotificationTask, DeliveryResult>, result: DeliveryResult) => {
    console.info(JSON.stringify({
      event: "notification.job.completed",
      jobId: job.id,
      taskId: job.data.id,
      channel: result.channel,
      attemptsMade: job.attemptsMade,
    }));
  });
  worker.on("failed", (job: Job<NotificationTask, DeliveryResult> | undefined, error: Error) => {
    console.error(JSON.stringify({
      event: "notification.job.failed",
      jobId: job?.id ?? null,
      taskId: job?.data.id ?? null,
      channel: job?.data.channel ?? null,
      attemptsMade: job?.attemptsMade ?? null,
      maxAttempts: job?.opts.attempts ?? config.attempts,
      error: error.message,
    }));
  });
  worker.on("error", (error) => {
    console.error(JSON.stringify({ event: "notification.worker.error", error: error.message }));
  });
  return worker;
}
