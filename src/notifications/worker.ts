import { Worker, type Job } from "bullmq";
import type { NotificationQueueConfig } from "../config.js";
import { NotificationCenter } from "./notification-center.js";
import type { NotificationTaskRepository } from "./repository.js";
import type { DeliveryResult, NotificationTask } from "./types.js";
import { PLATFORM_NAMESPACE } from "../branding.js";

export async function processNotificationTask(
  center: NotificationCenter,
  task: NotificationTask,
  repository?: NotificationTaskRepository,
  attempt = 1,
  maxAttempts = 1,
  saveReceipt?: (result: DeliveryResult) => Promise<void>,
): Promise<DeliveryResult> {
  if (repository && !await repository.markProcessing(task.id, attempt)) {
    const record = await repository.findById(task.id);
    if (!record) throw new Error("notification task is missing from durable storage");
    return { channel: task.channel, status: record.status === "sent" ? "sent" : "skipped",
      sentAt: record.completedAt ?? record.updatedAt, reason: "already completed" };
  }
  const result = task.deliveryReceipt ?? await center.deliver(task);
  if (!task.deliveryReceipt && result.status !== "failed" && saveReceipt) {
    try { await saveReceipt(result); }
    catch (error) {
      // If Redis cannot retain the receipt, preserve it in PostgreSQL before allowing a retry.
      await repository?.recordDelivery(task.id, result, attempt, false);
      throw error;
    }
  }
  await repository?.recordDelivery(task.id, result, attempt, result.status === "failed" && attempt >= maxAttempts);
  if (result.status === "failed") throw new Error(result.error ?? "notification delivery failed");
  return result;
}

export function createNotificationWorker(
  config: NotificationQueueConfig,
  center: NotificationCenter,
  repository?: NotificationTaskRepository,
): Worker<NotificationTask, DeliveryResult> {
  const worker = new Worker<NotificationTask, DeliveryResult>(
    config.name,
    (job) => processNotificationTask(center, job.data, repository, job.attemptsMade + 1,
      typeof job.opts.attempts === "number" ? job.opts.attempts : config.attempts,
      result => job.updateData({ ...job.data, deliveryReceipt: result })),
    {
      connection: { url: config.redisUrl, maxRetriesPerRequest: null },
      prefix: PLATFORM_NAMESPACE,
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
    const maxAttempts = typeof job?.opts.attempts === "number" ? job.opts.attempts : config.attempts;
    const finalFailure = (job?.attemptsMade ?? 0) >= maxAttempts;
    console.error(JSON.stringify({
      event: finalFailure ? "notification.dead-letter" : "notification.job.failed",
      jobId: job?.id ?? null,
      taskId: job?.data.id ?? null,
      channel: job?.data.channel ?? null,
      attemptsMade: job?.attemptsMade ?? null,
      maxAttempts,
      finalFailure,
      error: error.message,
    }));
  });
  worker.on("error", (error) => {
    console.error(JSON.stringify({ event: "notification.worker.error", error: error.message }));
  });
  return worker;
}
