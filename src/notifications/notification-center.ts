import type { DeliveryResult, NotificationChannel, NotificationTask } from "./types.js";

export class NotificationDeliveryError extends Error {
  constructor(public readonly results: DeliveryResult[]) {
    super("one or more notification deliveries failed");
    this.name = "NotificationDeliveryError";
  }
}

export type NotificationDeliveryGuard = (task: NotificationTask) => Promise<string | undefined>;

export class NotificationCenter {
  private readonly channels = new Map<string, NotificationChannel>();

  constructor(channels: Iterable<NotificationChannel>, private readonly guard?: NotificationDeliveryGuard) {
    for (const channel of channels) this.channels.set(channel.name, channel);
  }

  async deliver(task: NotificationTask): Promise<DeliveryResult> {
    if (task.message.expiresAt && !(Date.parse(task.message.expiresAt) > Date.now())) {
      return { channel: task.channel, status: "skipped", sentAt: new Date().toISOString(), reason: "notification expired" };
    }
    const channel = this.channels.get(task.channel);
    if (!channel) {
      return { channel: task.channel, status: "failed", sentAt: new Date().toISOString(),
        error: `notification channel '${task.channel}' is not configured` };
    }
    try {
      const reason = await this.guard?.(task);
      if (reason) return { channel: task.channel, status: "skipped", sentAt: new Date().toISOString(), reason };
      return await channel.send(task.message, task.event);
    } catch (error) {
      return { channel: task.channel, status: "failed", sentAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : "notification delivery failed" };
    }
  }
}
