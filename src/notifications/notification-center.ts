import type { DeliveryResult, NotificationChannel, NotificationTask } from "./types.js";

export class NotificationDeliveryError extends Error {
  constructor(public readonly results: DeliveryResult[]) {
    super("one or more notification deliveries failed");
    this.name = "NotificationDeliveryError";
  }
}

export class NotificationCenter {
  private readonly channels = new Map<string, NotificationChannel>();
  private readonly dedupExpiresAt = new Map<string, number>();

  constructor(channels: Iterable<NotificationChannel>) {
    for (const channel of channels) this.channels.set(channel.name, channel);
  }

  async deliver(task: NotificationTask): Promise<DeliveryResult> {
    const now = Date.now();
    for (const [key, expiresAt] of this.dedupExpiresAt) {
      if (expiresAt <= now) this.dedupExpiresAt.delete(key);
    }

    const channel = this.channels.get(task.channel);
    if (!channel) {
      return { channel: task.channel, status: "failed", sentAt: new Date().toISOString(),
        error: `notification channel '${task.channel}' is not configured` };
    }
    if (task.dedupWindowMs > 0 && this.dedupExpiresAt.has(task.dedupKey)) {
      return { channel: task.channel, status: "skipped", sentAt: new Date().toISOString(), reason: "duplicate event" };
    }

    try {
      const result = await channel.send(task.message, task.event);
      if (result.status === "sent" && task.dedupWindowMs > 0) {
        this.dedupExpiresAt.set(task.dedupKey, Date.now() + task.dedupWindowMs);
      }
      return result;
    } catch (error) {
      return { channel: task.channel, status: "failed", sentAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : "notification delivery failed" };
    }
  }
}
