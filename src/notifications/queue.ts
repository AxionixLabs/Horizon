import type { DomainEvent } from "../events/types.js";
import type { NotificationQueueResult, NotificationQueueStatus, NotificationTask } from "./types.js";
import { NotificationCenter, NotificationDeliveryError } from "./notification-center.js";
import { InMemoryNotificationTaskRepository, type NotificationTaskRepository } from "./repository.js";
import { NotificationRuleEngine } from "./rule-engine.js";

export interface NotificationQueue {
  enqueue(tasks: NotificationTask[]): Promise<NotificationQueueResult[]>;
  status(): Promise<NotificationQueueStatus>;
  retry(jobId: string): Promise<void>;
  cancel(jobId: string): Promise<void>;
  close(): Promise<void>;
}

export class NotificationTaskNotFoundError extends Error {}
export class NotificationTaskStateError extends Error {}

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

  async retry(): Promise<void> {
    throw new NotificationTaskStateError("inline notification tasks cannot be retried after delivery");
  }

  async cancel(): Promise<void> {
    throw new NotificationTaskStateError("inline notification tasks cannot be cancelled after delivery");
  }

  async close(): Promise<void> {
    this.dedupExpiresAt.clear();
  }
}

export class NotificationService {
  constructor(
    private readonly ruleEngine: NotificationRuleEngine,
    private readonly queue: NotificationQueue,
    private readonly repository: NotificationTaskRepository = new InMemoryNotificationTaskRepository(),
  ) {}

  async handle(event: DomainEvent): Promise<NotificationQueueResult[]> {
    const tasks = this.ruleEngine.evaluate(event);
    await this.repository.saveTasks(tasks);
    const completed: NotificationQueueResult[] = [];
    const pending: NotificationTask[] = [];
    for (const task of tasks) {
      const record = await this.repository.findById(task.id);
      if (record?.status === "sent" || record?.status === "cancelled") {
        completed.push({ taskId: task.id, channel: task.channel, status: record.status === "sent" ? "sent" : "skipped",
          recordedAt: record.completedAt ?? record.updatedAt, jobId: record.jobId, reason: "already completed" });
      } else pending.push(task);
    }
    try {
      const results = await this.queue.enqueue(pending);
      await this.repository.recordQueueResults(results);
      return [...completed, ...results];
    } catch (error) {
      if (error instanceof NotificationDeliveryError) {
        const results: NotificationQueueResult[] = pending.map((task, index) => {
          const result = error.results[index];
          return {
            taskId: task.id,
            channel: task.channel,
            status: result?.status ?? "failed",
            recordedAt: result?.sentAt ?? new Date().toISOString(),
            reason: result?.reason,
            error: result?.error ?? error.message,
          };
        });
        await this.repository.recordQueueResults(results);
      } else {
        await this.repository.markEnqueueFailed(pending.map((task) => task.id),
          error instanceof Error ? error.message : "notification enqueue failed");
      }
      throw error;
    }
  }

  status(): Promise<NotificationQueueStatus> {
    return this.queue.status();
  }

  task(id: string) {
    return this.repository.findById(id);
  }

  failures(channel?: string, limit = 20) {
    return this.repository.query({ status: "failed", channel, limit });
  }

  metrics() {
    return this.repository.metrics();
  }

  async retry(id: string) {
    const record = await this.repository.findById(id);
    if (!record) throw new NotificationTaskNotFoundError(`notification task '${id}' was not found`);
    if (record.status !== "failed" && record.status !== "enqueue_failed") {
      throw new NotificationTaskStateError(`notification task '${id}' is '${record.status}' and cannot be retried`);
    }
    if (record.jobId) {
      await this.queue.retry(record.jobId);
      await this.repository.markQueuedForRetry(id);
    } else {
      const results = await this.queue.enqueue([record.task]);
      await this.repository.recordQueueResults(results);
    }
    return this.repository.findById(id);
  }

  async cancel(id: string) {
    const record = await this.repository.findById(id);
    if (!record) throw new NotificationTaskNotFoundError(`notification task '${id}' was not found`);
    if (!["queued", "retrying", "failed", "enqueue_failed"].includes(record.status)) {
      throw new NotificationTaskStateError(`notification task '${id}' is '${record.status}' and cannot be cancelled`);
    }
    if (record.jobId) await this.queue.cancel(record.jobId);
    await this.repository.markCancelled(id);
    return this.repository.findById(id);
  }

  async retryFailures(channel?: string, limit = 20) {
    const failures = await this.failures(channel, limit);
    const results = [];
    for (const failure of failures) results.push(await this.retry(failure.task.id));
    return results;
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
