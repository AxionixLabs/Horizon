import type { QueryResultRow } from "pg";
import type { SqlExecutor } from "../storage/database.js";
import type { DomainEvent, EventSource, EventType } from "./types.js";

export interface EventQuery {
  type?: EventType;
  source?: EventSource;
  repository?: string;
  limit?: number;
}

export interface EventRepository {
  save(event: DomainEvent): Promise<void>;
  query(filter: EventQuery): Promise<DomainEvent[]>;
}

export class InMemoryEventRepository implements EventRepository {
  private readonly events = new Map<string, DomainEvent>();
  private readonly idsByDedupKey = new Map<string, string>();

  async save(event: DomainEvent): Promise<void> {
    if (this.idsByDedupKey.has(event.dedupKey)) return;
    this.events.set(event.id, structuredClone(event));
    this.idsByDedupKey.set(event.dedupKey, event.id);
  }

  async query(filter: EventQuery): Promise<DomainEvent[]> {
    const limit = Math.max(1, Math.min(filter.limit ?? 20, 100));
    return [...this.events.values()]
      .filter((event) => !filter.type || event.type === filter.type)
      .filter((event) => !filter.source || event.source === filter.source)
      .filter((event) => !filter.repository || event.repository === filter.repository)
      .sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt))
      .slice(0, limit)
      .map((event) => structuredClone(event));
  }
}

interface EventRow extends QueryResultRow {
  id: string;
  type: EventType;
  source: EventSource;
  occurred_at: Date;
  repository: string | null;
  branch: string | null;
  actor: string | null;
  commit_sha: string | null;
  dedup_key: string;
  payload: unknown;
}

function fromRow(row: EventRow): DomainEvent {
  return {
    id: row.id,
    type: row.type,
    source: row.source,
    occurredAt: row.occurred_at.toISOString(),
    repository: row.repository ?? undefined,
    branch: row.branch ?? undefined,
    actor: row.actor ?? undefined,
    commit: row.commit_sha ?? undefined,
    dedupKey: row.dedup_key,
    payload: row.payload,
  };
}

export class PostgresEventRepository implements EventRepository {
  constructor(private readonly database: SqlExecutor) {}

  async save(event: DomainEvent): Promise<void> {
    await this.database.query(
      `INSERT INTO domain_events
        (id, type, source, occurred_at, repository, branch, actor, commit_sha, dedup_key, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
       ON CONFLICT (dedup_key) DO NOTHING`,
      [event.id, event.type, event.source, event.occurredAt, event.repository ?? null, event.branch ?? null,
        event.actor ?? null, event.commit ?? null, event.dedupKey, JSON.stringify(event.payload)],
    );
  }

  async query(filter: EventQuery): Promise<DomainEvent[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown): void => {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    };
    if (filter.type) add("type", filter.type);
    if (filter.source) add("source", filter.source);
    if (filter.repository) add("repository", filter.repository);
    values.push(Math.max(1, Math.min(filter.limit ?? 20, 100)));
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.database.query<EventRow>(
      `SELECT id, type, source, occurred_at, repository, branch, actor, commit_sha, dedup_key, payload
       FROM domain_events ${where} ORDER BY occurred_at DESC LIMIT $${values.length}`,
      values,
    );
    return result.rows.map(fromRow);
  }
}
