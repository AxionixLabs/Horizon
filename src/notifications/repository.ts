import type { QueryResultRow } from "pg";
import type { SqlExecutor } from "../storage/database.js";
import type {
  DeliveryResult,
  NotificationQueueResult,
  NotificationTask,
  NotificationTaskMetrics,
  NotificationTaskQuery,
  NotificationTaskRecord,
  NotificationTaskStatus,
} from "./types.js";

export interface NotificationTaskRepository {
  saveTasks(tasks: NotificationTask[]): Promise<void>;
  recordQueueResults(results: NotificationQueueResult[]): Promise<void>;
  markEnqueueFailed(taskIds: string[], error: string): Promise<void>;
  markProcessing(taskId: string, attempt: number): Promise<void>;
  recordDelivery(taskId: string, result: DeliveryResult, attempt: number, finalFailure: boolean): Promise<void>;
  findById(id: string): Promise<NotificationTaskRecord | undefined>;
  query(filter: NotificationTaskQuery): Promise<NotificationTaskRecord[]>;
  markQueuedForRetry(id: string): Promise<void>;
  markCancelled(id: string): Promise<void>;
  metrics(): Promise<NotificationTaskMetrics>;
}

function statusForResult(result: NotificationQueueResult): NotificationTaskStatus {
  return result.status;
}

export class InMemoryNotificationTaskRepository implements NotificationTaskRepository {
  private readonly records = new Map<string, NotificationTaskRecord>();

  async saveTasks(tasks: NotificationTask[]): Promise<void> {
    for (const task of tasks) {
      if (!this.records.has(task.id)) {
        this.records.set(task.id, { task: structuredClone(task), status: "pending", attemptsMade: 0,
          updatedAt: task.createdAt, deliveries: [] });
      }
    }
  }

  async recordQueueResults(results: NotificationQueueResult[]): Promise<void> {
    for (const result of results) {
      const record = this.records.get(result.taskId);
      if (!record || record.status === "sent" || record.status === "cancelled") continue;
      record.status = statusForResult(result);
      record.jobId = result.jobId;
      record.queuedAt = result.status === "queued" ? result.recordedAt : record.queuedAt;
      record.completedAt = result.status === "sent" || result.status === "skipped" ? result.recordedAt : undefined;
      record.lastError = result.error;
      record.updatedAt = result.recordedAt;
      if (result.status !== "queued") {
        record.attemptsMade = 1;
        record.deliveries!.push({ attempt: 1, status: result.status, error: result.error,
          recordedAt: result.recordedAt, result: { channel: result.channel, status: result.status,
            sentAt: result.recordedAt, reason: result.reason, error: result.error } });
      }
    }
  }

  async markEnqueueFailed(taskIds: string[], error: string): Promise<void> {
    for (const id of taskIds) {
      const record = this.records.get(id);
      if (record) { record.status = "enqueue_failed"; record.lastError = error; record.updatedAt = new Date().toISOString(); }
    }
  }

  async markProcessing(taskId: string, attempt: number): Promise<void> {
    const record = this.records.get(taskId);
    if (record) { record.status = "processing"; record.attemptsMade = attempt; record.updatedAt = new Date().toISOString(); }
  }

  async recordDelivery(taskId: string, result: DeliveryResult, attempt: number, finalFailure: boolean): Promise<void> {
    const record = this.records.get(taskId);
    if (!record) return;
    record.status = result.status === "failed" && !finalFailure ? "retrying" : result.status;
    record.attemptsMade = attempt;
    record.lastError = result.error;
    record.completedAt = result.status !== "failed" || finalFailure ? result.sentAt : undefined;
    record.updatedAt = result.sentAt;
    record.deliveries!.push({ attempt, status: result.status, error: result.error, recordedAt: result.sentAt,
      result: structuredClone(result) });
  }

  async findById(id: string): Promise<NotificationTaskRecord | undefined> {
    const record = this.records.get(id);
    return record ? structuredClone(record) : undefined;
  }

  async query(filter: NotificationTaskQuery): Promise<NotificationTaskRecord[]> {
    const limit = Math.max(1, Math.min(filter.limit ?? 20, 100));
    return [...this.records.values()]
      .filter((record) => !filter.status || record.status === filter.status)
      .filter((record) => !filter.channel || record.task.channel === filter.channel)
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
      .slice(0, limit)
      .map((record) => structuredClone(record));
  }

  async markQueuedForRetry(id: string): Promise<void> {
    const record = this.records.get(id);
    if (record) { record.status = "queued"; record.lastError = undefined; record.completedAt = undefined;
      record.updatedAt = new Date().toISOString(); }
  }

  async markCancelled(id: string): Promise<void> {
    const record = this.records.get(id);
    if (record) { record.status = "cancelled"; record.completedAt = new Date().toISOString();
      record.updatedAt = record.completedAt; }
  }

  async metrics(): Promise<NotificationTaskMetrics> {
    const result: NotificationTaskMetrics = { total: 0, queued: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 };
    for (const record of this.records.values()) {
      result.total += 1;
      if (record.status === "queued" || record.status === "retrying") result.queued += 1;
      else if (record.status === "processing") result.processing += 1;
      else if (record.status === "sent" || record.status === "skipped") result.sent += 1;
      else if (record.status === "failed" || record.status === "enqueue_failed") result.failed += 1;
      else if (record.status === "cancelled") result.cancelled += 1;
    }
    return result;
  }
}

interface TaskRow extends QueryResultRow {
  task: NotificationTask;
  status: NotificationTaskStatus;
  queue_job_id: string | null;
  attempts_made: number;
  last_error: string | null;
  queued_at: Date | null;
  completed_at: Date | null;
  updated_at: Date;
}

interface DeliveryRow extends QueryResultRow {
  id: string;
  attempt: number;
  status: DeliveryResult["status"];
  error: string | null;
  result: DeliveryResult;
  recorded_at: Date;
}

function fromTaskRow(row: TaskRow): NotificationTaskRecord {
  return {
    task: row.task,
    status: row.status,
    jobId: row.queue_job_id ?? undefined,
    attemptsMade: row.attempts_made,
    lastError: row.last_error ?? undefined,
    queuedAt: row.queued_at?.toISOString(),
    completedAt: row.completed_at?.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class PostgresNotificationTaskRepository implements NotificationTaskRepository {
  constructor(private readonly database: SqlExecutor) {}

  async saveTasks(tasks: NotificationTask[]): Promise<void> {
    for (const task of tasks) {
      await this.database.query(
        `INSERT INTO notification_tasks
          (id, event_id, rule_id, channel, task, dedup_key, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'pending', $7, $7)
         ON CONFLICT (id) DO NOTHING`,
        [task.id, task.event.id, task.ruleId, task.channel, JSON.stringify(task), task.dedupKey, task.createdAt],
      );
    }
  }

  async recordQueueResults(results: NotificationQueueResult[]): Promise<void> {
    for (const result of results) {
      const completedAt = result.status === "sent" || result.status === "skipped" ? result.recordedAt : null;
      await this.database.query(
        `UPDATE notification_tasks SET status = $2, queue_job_id = COALESCE($3, queue_job_id),
           queued_at = CASE WHEN $2 = 'queued' THEN $4::timestamptz ELSE queued_at END,
           completed_at = $5::timestamptz, attempts_made = CASE WHEN $2 = 'queued' THEN attempts_made ELSE 1 END,
           last_error = $6, updated_at = $4::timestamptz WHERE id = $1 AND status NOT IN ('sent', 'cancelled')`,
        [result.taskId, statusForResult(result), result.jobId ?? null, result.recordedAt, completedAt, result.error ?? null],
      );
      if (result.status !== "queued") {
        const delivery: DeliveryResult = { channel: result.channel, status: result.status, sentAt: result.recordedAt,
          reason: result.reason, error: result.error };
        await this.insertDelivery(result.taskId, delivery, 1);
      }
    }
  }

  async markEnqueueFailed(taskIds: string[], error: string): Promise<void> {
    if (taskIds.length === 0) return;
    await this.database.query(
      `UPDATE notification_tasks SET status = 'enqueue_failed', last_error = $2, updated_at = now()
       WHERE id = ANY($1::text[])`, [taskIds, error],
    );
  }

  async markProcessing(taskId: string, attempt: number): Promise<void> {
    await this.database.query(
      "UPDATE notification_tasks SET status = 'processing', attempts_made = $2, updated_at = now() WHERE id = $1",
      [taskId, attempt],
    );
  }

  async recordDelivery(taskId: string, result: DeliveryResult, attempt: number, finalFailure: boolean): Promise<void> {
    await this.insertDelivery(taskId, result, attempt);
    const status = result.status === "failed" && !finalFailure ? "retrying" : result.status;
    const completed = result.status !== "failed" || finalFailure;
    await this.database.query(
      `UPDATE notification_tasks SET status = $2, attempts_made = $3, last_error = $4,
       completed_at = CASE WHEN $5 THEN $6::timestamptz ELSE NULL END, updated_at = $6::timestamptz WHERE id = $1`,
      [taskId, status, attempt, result.error ?? null, completed, result.sentAt],
    );
  }

  private async insertDelivery(taskId: string, result: DeliveryResult, attempt: number): Promise<void> {
    await this.database.query(
      `INSERT INTO notification_deliveries (task_id, attempt, status, error, result, recorded_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [taskId, attempt, result.status, result.error ?? null, JSON.stringify(result), result.sentAt],
    );
  }

  async findById(id: string): Promise<NotificationTaskRecord | undefined> {
    const taskResult = await this.database.query<TaskRow>(
      `SELECT task, status, queue_job_id, attempts_made, last_error, queued_at, completed_at, updated_at
       FROM notification_tasks WHERE id = $1`, [id],
    );
    const row = taskResult.rows[0];
    if (!row) return undefined;
    const deliveryResult = await this.database.query<DeliveryRow>(
      `SELECT id::text, attempt, status, error, result, recorded_at
       FROM notification_deliveries WHERE task_id = $1 ORDER BY attempt DESC, id DESC`, [id],
    );
    return { ...fromTaskRow(row), deliveries: deliveryResult.rows.map((delivery) => ({
      id: delivery.id,
      attempt: delivery.attempt,
      status: delivery.status,
      error: delivery.error ?? undefined,
      recordedAt: delivery.recorded_at.toISOString(),
      result: delivery.result,
    })) };
  }

  async query(filter: NotificationTaskQuery): Promise<NotificationTaskRecord[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown): void => {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    };
    if (filter.status) add("status", filter.status);
    if (filter.channel) add("channel", filter.channel);
    values.push(Math.max(1, Math.min(filter.limit ?? 20, 100)));
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.database.query<TaskRow>(
      `SELECT task, status, queue_job_id, attempts_made, last_error, queued_at, completed_at, updated_at
       FROM notification_tasks ${where} ORDER BY updated_at DESC LIMIT $${values.length}`, values,
    );
    return result.rows.map(fromTaskRow);
  }

  async markQueuedForRetry(id: string): Promise<void> {
    await this.database.query(
      `UPDATE notification_tasks SET status = 'queued', last_error = NULL, completed_at = NULL, updated_at = now()
       WHERE id = $1`, [id],
    );
  }

  async markCancelled(id: string): Promise<void> {
    await this.database.query(
      `UPDATE notification_tasks SET status = 'cancelled', completed_at = now(), updated_at = now() WHERE id = $1`, [id],
    );
  }

  async metrics(): Promise<NotificationTaskMetrics> {
    const result = await this.database.query<{ status: NotificationTaskStatus; count: string }>(
      "SELECT status, count(*)::text AS count FROM notification_tasks GROUP BY status",
    );
    const metrics: NotificationTaskMetrics = { total: 0, queued: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 };
    for (const row of result.rows) {
      const count = Number.parseInt(row.count, 10);
      metrics.total += count;
      if (row.status === "queued" || row.status === "retrying") metrics.queued += count;
      else if (row.status === "processing") metrics.processing += count;
      else if (row.status === "sent" || row.status === "skipped") metrics.sent += count;
      else if (row.status === "failed" || row.status === "enqueue_failed") metrics.failed += count;
      else if (row.status === "cancelled") metrics.cancelled += count;
    }
    return metrics;
  }
}
