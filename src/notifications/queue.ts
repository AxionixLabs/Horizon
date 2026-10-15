import type { DomainEvent } from "../events/types.js";
import type { DeliveryResult, NotificationQueueResult, NotificationQueueStatus, NotificationTask, NotificationTaskRecord } from "./types.js";
import { NotificationCenter, NotificationDeliveryError } from "./notification-center.js";
import { InMemoryNotificationTaskRepository, type NotificationTaskRepository } from "./repository.js";
import { NotificationRuleEngine } from "./rule-engine.js";
import { FINAL_TASK_STATES } from "./state.js";

export interface NotificationJobState {
  state: string;
  result?: DeliveryResult;
  attemptsMade: number;
  error?: string;
}

export interface NotificationQueue {
  enqueue(tasks: NotificationTask[]): Promise<NotificationQueueResult[]>;
  status(): Promise<NotificationQueueStatus>;
  retry(jobId: string): Promise<void>;
  cancel(jobId: string): Promise<void>;
  inspect?(jobId: string): Promise<NotificationJobState | undefined>;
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
    const evaluated = this.ruleEngine.evaluate(event);
    const tasks = await this.repository.saveTasks(evaluated);
    const completed: NotificationQueueResult[] = [];
    const pending: NotificationTask[] = [];
    for (const [index, task] of tasks.entries()) {
      const incoming = evaluated[index];
      const duplicateIngress = Boolean(incoming && incoming.event.id !== task.event.id && incoming.dedupKey === task.dedupKey);
      const record = await this.repository.findById(task.id);
      if (record?.status === "failed" && this.queue instanceof InlineNotificationQueue) {
        if (duplicateIngress) completed.push({ taskId: task.id, channel: task.channel, status: "skipped",
          recordedAt: record.completedAt ?? record.updatedAt, jobId: record.jobId, reason: "duplicate event" });
        else if (await this.repository.prepareRetry(task.id)) pending.push(record.task);
      } else if (record && (FINAL_TASK_STATES.includes(record.status) || record.status === "failed")) {
        completed.push({ taskId: task.id, channel: task.channel,
          status: duplicateIngress || record.status === "skipped" ? "skipped" : record.status === "sent" ? "sent" : "failed",
          recordedAt: record.completedAt ?? record.updatedAt, jobId: record.jobId,
          reason: duplicateIngress ? "duplicate event" : "already completed" });
      } else if (record && ["queued", "processing", "retrying"].includes(record.status)) {
        completed.push({ taskId: task.id, channel: task.channel, status: duplicateIngress ? "skipped" : "queued",
          recordedAt: record.updatedAt, jobId: record.jobId, reason: duplicateIngress ? "duplicate event" : undefined });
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
    return this.repository.query({ statuses: ["failed", "enqueue_failed"], channel, limit });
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
    if (!await this.repository.prepareRetry(id)) throw new NotificationTaskStateError("task changed before retry");
    try {
      const job = this.queue.inspect ? await this.queue.inspect(record.jobId ?? id) : undefined;
      if ((job?.state === "failed" && !job.result) || (!this.queue.inspect && record.jobId)) {
        await this.queue.retry(record.jobId ?? id);
        await this.repository.recordQueueResults([{ taskId: id, channel: record.task.channel,
          status: "queued", recordedAt: new Date().toISOString(), jobId: record.jobId ?? id }]);
      } else await this.recoverRecord(record, job);
    } catch (error) {
      await this.repository.markEnqueueFailed([id], "notification retry failed");
      throw error;
    }
    return this.repository.findById(id);
  }

  async cancel(id: string) {
    const record = await this.repository.findById(id);
    if (!record) throw new NotificationTaskNotFoundError(`notification task '${id}' was not found`);
    if (!["pending", "queued", "retrying", "failed", "enqueue_failed"].includes(record.status)) {
      throw new NotificationTaskStateError(`notification task '${id}' is '${record.status}' and cannot be cancelled`);
    }
    const jobId = record.jobId ?? id;
    const job = this.queue.inspect ? await this.queue.inspect(jobId) : undefined;
    if (job?.result && job.result.status !== "failed") {
      await this.recoverRecord(record, job);
      return this.repository.findById(id);
    }
    if (job || (record.jobId && !this.queue.inspect)) await this.queue.cancel(jobId);
    await this.repository.markCancelled(id);
    return this.repository.findById(id);
  }

  async retryFailures(channel?: string, limit = 20) {
    const failures = await this.failures(channel, limit);
    const results = [];
    for (const failure of failures) results.push(await this.retry(failure.task.id));
    return results;
  }

  /** Reconcile the durable task with Redis; completed jobs restore their receipt without sending again. */
  private async recoverRecord(record: NotificationTaskRecord, job?: NotificationJobState): Promise<void> {
    if (job?.result && job.result.status !== "failed") {
      await this.repository.recordDelivery(record.task.id, job.result, Math.max(1, job.attemptsMade), true);
    } else if (job?.state === "completed") {
      if (!job.result) throw new NotificationTaskStateError("completed queue job has no delivery receipt");
      await this.repository.recordDelivery(record.task.id, job.result, Math.max(1, job.attemptsMade), true);
    } else if (job?.state === "failed") {
      await this.repository.recordDelivery(record.task.id, { channel: record.task.channel, status: "failed",
        sentAt: new Date().toISOString(), error: job.error ?? "notification queue job failed" }, Math.max(1, job.attemptsMade), true);
    } else if (job) {
      await this.repository.recordQueueResults([{ taskId: record.task.id, channel: record.task.channel,
        status: "queued", recordedAt: new Date().toISOString(), jobId: record.jobId ?? record.task.id }]);
    } else {
      // The worker also checks the database, so a stale replay cannot resend a terminal task.
      const current = await this.repository.findById(record.task.id);
      if (!current || FINAL_TASK_STATES.includes(current.status)) return;
      await this.repository.recordQueueResults(await this.queue.enqueue([current.task]));
    }
  }

  async recover(updatedBefore: string): Promise<{ checked: number; errors: number }> {
    const records = await this.repository.query({ statuses: ["pending", "enqueue_failed", "queued", "retrying", "processing"],
      updatedBefore, oldestFirst: true, limit: 100 });
    let errors = 0;
    for (const record of records) {
      try {
        const job = await this.queue.inspect?.(record.jobId ?? record.task.id);
        await this.recoverRecord(record, job);
      } catch {
        errors++;
        await this.repository.markEnqueueFailed([record.task.id], "notification recovery failed");
      }
    }
    return { checked: records.length, errors };
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
