import type { DeliveryResult, NotificationChannel, NotificationTask } from "./types.js";

export class NotificationDeliveryError extends Error {
  constructor(public readonly results: DeliveryResult[]) {
    super("one or more notification deliveries failed");
    this.name = "NotificationDeliveryError";
  }
}

export class NotificationCenter {
  private readonly channels = new Map<string, NotificationChannel>();

  constructor(channels: Iterable<NotificationChannel>) {
    for (const channel of channels) this.channels.set(channel.name, channel);
  }

  async deliver(task: NotificationTask): Promise<DeliveryResult> {
    const channel = this.channels.get(task.channel);
    if (!channel) {
      return { channel: task.channel, status: "failed", sentAt: new Date().toISOString(),
        error: `notification channel '${task.channel}' is not configured` };
    }
    try {
      return await channel.send(task.message, task.event);
    } catch (error) {
      return { channel: task.channel, status: "failed", sentAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : "notification delivery failed" };
    }
  }
}
