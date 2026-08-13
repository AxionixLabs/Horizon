import { randomUUID } from "node:crypto";
import type { DeliveryJob, JobQueue, Repository, Webhook } from "./domain.js";
import { formatNotification } from "./notification.js";
import { formatGitPush } from "./git-push-formatter.js";

export class NotificationBus {
  constructor(
    private readonly repository: Repository,
    private readonly queue: JobQueue,
  ) {}

  async publish(webhook: Webhook, payload: unknown): Promise<{ id: string; queued: number; duplicate: boolean }> {
    const notification = webhook.formatter === "github-gitlab-push"
      ? formatGitPush(webhook, payload)
      : formatNotification(webhook, payload);
    const duplicate = await this.queue.isDuplicate(notification.dedupKey, 24 * 60 * 60);
    if (duplicate) return { id: notification.id, queued: 0, duplicate: true };
    const jobs: DeliveryJob[] = webhook.channelIds.map((channelId) => ({
      id: randomUUID(), notification, channelId, attempt: 1,
    }));
    for (const job of jobs) {
      await this.repository.appendDelivery({
        jobId: job.id, notificationId: notification.id, channelId: job.channelId,
        attempt: job.attempt, status: "pending", createdAt: new Date().toISOString(),
      });
      await this.queue.enqueue(job);
    }
    return { id: notification.id, queued: jobs.length, duplicate: false };
  }
}
