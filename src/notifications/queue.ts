import type { DomainEvent } from "../events/types.js";
import type { NotificationQueueResult, NotificationQueueStatus, NotificationTask } from "./types.js";
import { NotificationCenter, NotificationDeliveryError } from "./notification-center.js";
import { NotificationRuleEngine } from "./rule-engine.js";

export interface NotificationQueue {
  enqueue(tasks: NotificationTask[]): Promise<NotificationQueueResult[]>;
  status(): Promise<NotificationQueueStatus>;
  close(): Promise<void>;
}

/** Inline delivery keeps local development and focused tests independent from Redis. */
export class InlineNotificationQueue implements NotificationQueue {
  private readonly dedupExpiresAt = new Map<string, number>();

  constructor(private readonly center: NotificationCenter) {}

  async enqueue(tasks: NotificationTask[]): Promise<NotificationQueueResult[]> {
    const now = Date.now();
    for (const [key, expiresAt] of this.dedupExpiresAt) {
      if (expiresAt <= now) this.dedupExpiresAt.delete(key);
    }
    const outcomes = await Promise.all(tasks.map(async (task) => {
      if (task.dedupWindowMs > 0 && this.dedupExpiresAt.has(task.dedupKey)) {
        return { task, result: { channel: task.channel, status: "skipped" as const,
          sentAt: new Date().toISOString(), reason: "duplicate event" } };
      }
      const result = await this.center.deliver(task);
      if (result.status === "sent" && task.dedupWindowMs > 0) {
        this.dedupExpiresAt.set(task.dedupKey, Date.now() + task.dedupWindowMs);
      }
      return { task, result };
    }));
    const deliveryResults = outcomes.map((outcome) => outcome.result);
    if (deliveryResults.some((result) => result.status === "failed")) {
      throw new NotificationDeliveryError(deliveryResults);
    }
    return outcomes.map(({ task, result }) => ({
      taskId: task.id,
      channel: result.channel,
      status: result.status,
      recordedAt: result.sentAt,
      reason: result.reason,
      error: result.error,
    }));
  }

  async status(): Promise<NotificationQueueStatus> {
    return { driver: "inline", name: "inline", ready: true, paused: false, workers: 0,
      counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 } };
  }

  async close(): Promise<void> {
    this.dedupExpiresAt.clear();
  }
}

export class NotificationService {
  constructor(
    private readonly ruleEngine: NotificationRuleEngine,
    private readonly queue: NotificationQueue,
  ) {}

  async handle(event: DomainEvent): Promise<NotificationQueueResult[]> {
    return this.queue.enqueue(this.ruleEngine.evaluate(event));
  }

  status(): Promise<NotificationQueueStatus> {
    return this.queue.status();
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
