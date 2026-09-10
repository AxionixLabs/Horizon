import type { DomainEvent } from "../events/types.js";
import type { DeliveryResult, NotificationTask } from "./types.js";
import { NotificationCenter, NotificationDeliveryError } from "./notification-center.js";
import { NotificationRuleEngine } from "./rule-engine.js";

export interface NotificationQueue {
  enqueue(tasks: NotificationTask[]): Promise<DeliveryResult[]>;
}

/** Inline delivery keeps the current webhook response semantics and can be replaced by a worker-backed queue. */
export class InlineNotificationQueue implements NotificationQueue {
  constructor(private readonly center: NotificationCenter) {}

  async enqueue(tasks: NotificationTask[]): Promise<DeliveryResult[]> {
    return Promise.all(tasks.map((task) => this.center.deliver(task)));
  }
}

export class NotificationService {
  constructor(
    private readonly ruleEngine: NotificationRuleEngine,
    private readonly queue: NotificationQueue,
  ) {}

  async handle(event: DomainEvent): Promise<DeliveryResult[]> {
    const results = await this.queue.enqueue(this.ruleEngine.evaluate(event));
    if (results.some((result) => result.status === "failed")) throw new NotificationDeliveryError(results);
    return results;
  }
}
