import type { QueryResultRow } from "pg";
import type { SqlExecutor } from "../storage/database.js";
import { AWAITING_QUEUE_STATES, FINAL_TASK_STATES, countTask, emptyMetrics } from "./state.js";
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
  saveTasks(tasks: NotificationTask[]): Promise<NotificationTask[]>;
  recordQueueResults(results: NotificationQueueResult[]): Promise<void>;
  markEnqueueFailed(taskIds: string[], error: string): Promise<void>;
  markProcessing(taskId: string, attempt: number): Promise<boolean>;
  recordDelivery(taskId: string, result: DeliveryResult, attempt: number, finalFailure: boolean): Promise<void>;
  findById(id: string): Promise<NotificationTaskRecord | undefined>;
  query(filter: NotificationTaskQuery): Promise<NotificationTaskRecord[]>;
  prepareRetry(id: string): Promise<boolean>;
  markCancelled(id: string): Promise<void>;
  metrics(): Promise<NotificationTaskMetrics>;
}

function statusForResult(result: NotificationQueueResult): NotificationTaskStatus {
  return result.status;
}

export class InMemoryNotificationTaskRepository implements NotificationTaskRepository {
  private readonly records = new Map<string, NotificationTaskRecord>();

  async saveTasks(tasks: NotificationTask[]): Promise<NotificationTask[]> {
    const saved: NotificationTask[] = [];
    for (const task of tasks) {
      const existing = [...this.records.values()].filter(record => {
        const businessKey = `${task.ruleId}:${task.channel}:`;
        const sameBusiness = task.dedupKey.startsWith(businessKey)
          && record.task.ruleId === task.ruleId && record.task.channel === task.channel
          && record.task.dedupKey === task.dedupKey;
        const sameLegacy = record.task.event.id === task.event.id && record.task.ruleId === task.ruleId
          && record.task.channel === task.channel;
        return sameBusiness || sameLegacy;
      })
        .sort((a, b) => Number(FINAL_TASK_STATES.includes(b.status)) - Number(FINAL_TASK_STATES.includes(a.status)))[0];
      if (existing) { saved.push(structuredClone(existing.task)); continue; }
      if (!this.records.has(task.id)) this.records.set(task.id, { task: structuredClone(task), status: "pending",
        attemptsMade: 0, updatedAt: task.createdAt, deliveries: [] });
      saved.push(structuredClone(this.records.get(task.id)!.task));
    }
    return saved;
  }

  async recordQueueResults(results: NotificationQueueResult[]): Promise<void> {
    for (const result of results) {
      const record = this.records.get(result.taskId);
      if (!record || !AWAITING_QUEUE_STATES.includes(record.status)) continue;
      record.status = statusForResult(result);
      record.jobId = result.jobId;
      record.queuedAt = result.status === "queued" ? result.recordedAt : record.queuedAt;
      record.completedAt = result.status === "sent" || result.status === "skipped" ? result.recordedAt : undefined;
      record.lastError = result.error;
      record.skipReason = result.status === "skipped" ? result.reason : undefined;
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
      if (record && AWAITING_QUEUE_STATES.includes(record.status)) { record.status = "enqueue_failed"; record.lastError = error; record.updatedAt = new Date().toISOString(); }
    }
  }

  async markProcessing(taskId: string, attempt: number): Promise<boolean> {
    const record = this.records.get(taskId);
    if (!record || FINAL_TASK_STATES.includes(record.status)) return false;
    record.status = "processing"; record.attemptsMade = attempt; record.updatedAt = new Date().toISOString();
    return true;
  }

  async recordDelivery(taskId: string, result: DeliveryResult, attempt: number, finalFailure: boolean): Promise<void> {
    const record = this.records.get(taskId);
    if (!record || FINAL_TASK_STATES.includes(record.status)) return;
    record.status = result.status === "failed" && !finalFailure ? "retrying" : result.status;
    record.attemptsMade = attempt;
    record.lastError = result.error;
    record.skipReason = result.status === "skipped" ? result.reason : undefined;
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
      .filter((record) => !filter.eventId || record.task.event.id === filter.eventId)
      .filter((record) => !filter.eventRepository || record.task.event.repository === filter.eventRepository)
      .filter((record) => !filter.status || record.status === filter.status)
      .filter((record) => !filter.statuses || filter.statuses.includes(record.status))
      .filter((record) => !filter.updatedBefore || record.updatedAt < filter.updatedBefore)
      .filter((record) => !filter.channel || record.task.channel === filter.channel)
      .sort((left, right) => (filter.oldestFirst ? 1 : -1) * (Date.parse(left.updatedAt) - Date.parse(right.updatedAt)))
      .slice(0, limit)
      .map((record) => structuredClone(record));
  }

  async prepareRetry(id: string): Promise<boolean> {
    const record = this.records.get(id);
    if (!record || !["failed", "enqueue_failed"].includes(record.status)) return false;
    record.status = "pending"; record.lastError = undefined; record.completedAt = undefined;
    record.updatedAt = new Date().toISOString();
    return true;
  }

  async markCancelled(id: string): Promise<void> {
    const record = this.records.get(id);
    if (record && !FINAL_TASK_STATES.includes(record.status) && record.status !== "processing") { record.status = "cancelled"; record.completedAt = new Date().toISOString();
      record.updatedAt = record.completedAt; }
  }

  async metrics(): Promise<NotificationTaskMetrics> {
    const result = emptyMetrics();
    for (const record of this.records.values()) countTask(result, record.status, 1, record.skipReason);
    return result;
  }
}

interface TaskRow extends QueryResultRow {
  task: NotificationTask;
  status: NotificationTaskStatus;
  queue_job_id: string | null;
  attempts_made: number;
  last_error: string | null;
  skip_reason: string | null;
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
    skipReason: row.skip_reason ?? undefined,
    queuedAt: row.queued_at?.toISOString(),
    completedAt: row.completed_at?.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class PostgresNotificationTaskRepository implements NotificationTaskRepository {
  constructor(private readonly database: SqlExecutor) {}

  async saveTasks(tasks: NotificationTask[]): Promise<NotificationTask[]> {
    if (!tasks.length) return [];
    // Reuse pre-upgrade UUID tasks and preserve their frozen messages.
    const result = await this.database.query<{ task: NotificationTask }>(`WITH incoming AS (
      SELECT entry.value AS task,
        entry.value #>> '{event,id}' AS event_id,
        entry.value->>'ruleId' AS rule_id,
        entry.value->>'channel' AS channel,
        entry.value->>'dedupKey' AS dedup_key
      FROM jsonb_array_elements($1::jsonb) AS entry(value)
    ), canonical AS (
      SELECT COALESCE((SELECT existing.task FROM notification_tasks AS existing
        WHERE existing.rule_id = incoming.rule_id AND existing.channel = incoming.channel
          AND (existing.event_id = incoming.event_id OR (
            existing.dedup_key = incoming.dedup_key
            AND incoming.dedup_key LIKE incoming.rule_id || ':' || incoming.channel || ':%'
          ))
        ORDER BY (existing.status IN ('sent', 'skipped', 'cancelled')) DESC, existing.created_at LIMIT 1), incoming.task) AS task
      FROM incoming
    ) INSERT INTO notification_tasks (id, event_id, rule_id, channel, task, dedup_key, status, created_at, updated_at)
      SELECT task->>'id', task #>> '{event,id}', task->>'ruleId', task->>'channel', task, task->>'dedupKey',
        'pending', (task->>'createdAt')::timestamptz, (task->>'createdAt')::timestamptz FROM canonical
      ON CONFLICT (id) DO UPDATE SET id = notification_tasks.id RETURNING task`, [JSON.stringify(tasks)]);
    return result.rows.map(row => row.task);
  }

  async recordQueueResults(results: NotificationQueueResult[]): Promise<void> {
    for (const result of results) {
      const completedAt = result.status === "sent" || result.status === "skipped" ? result.recordedAt : null;
      await this.database.query(
        `WITH changed AS (UPDATE notification_tasks SET status = $2, queue_job_id = COALESCE($3, queue_job_id),
           queued_at = CASE WHEN $2 = 'queued' THEN $4::timestamptz ELSE queued_at END,
           completed_at = $5::timestamptz, attempts_made = CASE WHEN $2 = 'queued' THEN attempts_made ELSE 1 END,
           last_error = $6, skip_reason = CASE WHEN $2 = 'skipped' THEN $7 ELSE NULL END,
           updated_at = $4::timestamptz WHERE id = $1 AND status IN ('pending', 'enqueue_failed') RETURNING id)
         INSERT INTO notification_deliveries (task_id, attempt, status, error, result, recorded_at)
           SELECT id, 1, $2, $6, $8::jsonb, $4::timestamptz FROM changed WHERE $2 <> 'queued'`,
        [result.taskId, statusForResult(result), result.jobId ?? null, result.recordedAt, completedAt, result.error ?? null,
          result.reason ?? null, JSON.stringify({ channel: result.channel, status: result.status, sentAt: result.recordedAt,
            reason: result.reason, error: result.error })],
      );
    }
  }

  async markEnqueueFailed(taskIds: string[], error: string): Promise<void> {
    if (!taskIds.length) return;
    await this.database.query(`UPDATE notification_tasks SET status = 'enqueue_failed', last_error = $2, updated_at = now()
      WHERE id = ANY($1::text[]) AND status IN ('pending', 'enqueue_failed')`, [taskIds, error]);
  }

  async markProcessing(taskId: string, attempt: number): Promise<boolean> {
    const result = await this.database.query(`UPDATE notification_tasks SET status = 'processing', attempts_made = $2, updated_at = now()
      WHERE id = $1 AND status NOT IN ('sent', 'skipped', 'cancelled') RETURNING id`, [taskId, attempt]);
    return Boolean(result.rowCount);
  }

  async recordDelivery(taskId: string, result: DeliveryResult, attempt: number, finalFailure: boolean): Promise<void> {
    const status = result.status === "failed" && !finalFailure ? "retrying" : result.status;
    await this.database.query(
      `WITH changed AS (UPDATE notification_tasks SET status = $2, attempts_made = $3, last_error = $4,
       completed_at = CASE WHEN $5 THEN $6::timestamptz ELSE NULL END, updated_at = $6::timestamptz,
       skip_reason = CASE WHEN $2 = 'skipped' THEN $7 ELSE NULL END
       WHERE id = $1 AND status NOT IN ('sent', 'skipped', 'cancelled') RETURNING id)
       INSERT INTO notification_deliveries (task_id, attempt, status, error, result, recorded_at)
         SELECT id, $3, $8, $4, $9::jsonb, $6::timestamptz FROM changed`,
      [taskId, status, attempt, result.error ?? null, result.status !== "failed" || finalFailure,
        result.sentAt, result.reason ?? null, result.status, JSON.stringify(result)],
    );
  }

  async findById(id: string): Promise<NotificationTaskRecord | undefined> {
    const taskResult = await this.database.query<TaskRow>(
      `SELECT task, status, queue_job_id, attempts_made, last_error, skip_reason, queued_at, completed_at, updated_at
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
    if (filter.eventId) add("event_id", filter.eventId);
    if (filter.eventRepository) add("task->'event'->>'repository'", filter.eventRepository);
    if (filter.status) add("status", filter.status);
    if (filter.statuses) { values.push(filter.statuses); conditions.push(`status = ANY($${values.length}::text[])`); }
    if (filter.updatedBefore) { values.push(filter.updatedBefore); conditions.push(`updated_at < $${values.length}::timestamptz`); }
    if (filter.channel) add("channel", filter.channel);
    values.push(Math.max(1, Math.min(filter.limit ?? 20, 100)));
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.database.query<TaskRow>(
      `SELECT task, status, queue_job_id, attempts_made, last_error, skip_reason, queued_at, completed_at, updated_at
       FROM notification_tasks ${where} ORDER BY updated_at ${filter.oldestFirst ? "ASC" : "DESC"} LIMIT $${values.length}`, values,
    );
    return result.rows.map(fromTaskRow);
  }

  async prepareRetry(id: string): Promise<boolean> {
    const result = await this.database.query(`UPDATE notification_tasks SET status = 'pending', last_error = NULL,
      completed_at = NULL, updated_at = now() WHERE id = $1 AND status IN ('failed', 'enqueue_failed') RETURNING id`, [id]);
    return Boolean(result.rowCount);
  }

  async markCancelled(id: string): Promise<void> {
    await this.database.query(
      `UPDATE notification_tasks SET status = 'cancelled', completed_at = now(), updated_at = now()
       WHERE id = $1 AND status NOT IN ('sent', 'skipped', 'cancelled', 'processing')`, [id],
    );
  }

  async metrics(): Promise<NotificationTaskMetrics> {
    const result = await this.database.query<{ status: NotificationTaskStatus; count: string; skip_reason: string | null }>(
      "SELECT status, skip_reason, count(*)::text AS count FROM notification_tasks GROUP BY status, skip_reason",
    );
    const metrics = emptyMetrics();
    for (const row of result.rows) countTask(metrics, row.status, Number.parseInt(row.count, 10), row.skip_reason ?? undefined);
    return metrics;
  }
}
