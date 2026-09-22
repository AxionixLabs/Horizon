import type { NotificationTaskMetrics, NotificationTaskStatus } from "./types.js";

export const FINAL_TASK_STATES: readonly NotificationTaskStatus[] = ["sent", "skipped", "cancelled"];
export const AWAITING_QUEUE_STATES: readonly NotificationTaskStatus[] = ["pending", "enqueue_failed"];

export function emptyMetrics(): NotificationTaskMetrics {
  return { total: 0, pending: 0, queued: 0, processing: 0, sent: 0, failed: 0, cancelled: 0,
    skipped: 0, expired: 0, duplicates: 0 };
}

export function countTask(metrics: NotificationTaskMetrics, status: NotificationTaskStatus, count: number, reason?: string): void {
  metrics.total += count;
  if (status === "retrying") metrics.queued += count;
  else if (status === "enqueue_failed") metrics.failed += count;
  else metrics[status] += count;
  if (status === "skipped" && reason === "notification expired") metrics.expired += count;
  if (status === "skipped" && reason === "duplicate event") metrics.duplicates += count;
}
