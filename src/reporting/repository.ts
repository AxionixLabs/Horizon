import type { DomainEvent } from "../events/types.js";
import type { SqlExecutor } from "../storage/database.js";
import type { QaDigest } from "./digest.js";
import { initialBaseline, previousDate, snapshotIndex, type QaBaseline, type QaSnapshot, type QaSnapshotIndex } from "./snapshot.js";

export interface QaReportRepository {
  get(scope: string, date: string): Promise<QaSnapshot | undefined>;
  list(scope: string): Promise<QaSnapshotIndex[]>;
  baseline(scope: string): Promise<QaBaseline | undefined>;
  previousReport(scope: string, before: string): Promise<QaSnapshot | undefined>;
  insert(snapshot: QaSnapshot): Promise<void>;
  freezeEvent(scope: string, date: string, event: DomainEvent<QaDigest>): Promise<void>;
  markQueued(scope: string, date: string, at: string): Promise<void>;
  exclusive<T>(scope: string, run: (repository: QaReportRepository) => Promise<T>): Promise<T | undefined>;
}

export class InMemoryQaReportRepository implements QaReportRepository {
  private snapshots = new Map<string, QaSnapshot>();
  private baselines = new Map<string, QaBaseline>();
  private busy = new Set<string>();
  async get(scope: string, date: string) { return structuredClone(this.snapshots.get(`${scope}:${date}`)); }
  async list(scope: string) {
    return [...this.snapshots.values()].filter(item => item.scope === scope)
      .sort((a, b) => b.date.localeCompare(a.date)).map(item => structuredClone(snapshotIndex(item)));
  }
  async baseline(scope: string) { return structuredClone(this.baselines.get(scope)); }
  async previousReport(scope: string, before: string) {
    return structuredClone([...this.snapshots.values()].filter(item => item.scope === scope && item.date < before && item.queuedAt)
      .sort((a, b) => b.date.localeCompare(a.date))[0]);
  }
  async insert(snapshot: QaSnapshot) {
    const key = `${snapshot.scope}:${snapshot.date}`;
    if (this.snapshots.has(key)) return;
    this.snapshots.set(key, structuredClone(snapshot));
    if (!this.baselines.has(snapshot.scope)) this.baselines.set(snapshot.scope, initialBaseline(snapshot));
    for (const [id, item] of this.snapshots) {
      if (item.date < previousDate(snapshot.date, 89)) this.snapshots.delete(id);
    }
  }
  async freezeEvent(scope: string, date: string, event: DomainEvent<QaDigest>) {
    const item = this.snapshots.get(`${scope}:${date}`)!;
    item.event ??= structuredClone(event);
    item.digest = structuredClone(item.event.payload);
  }
  async markQueued(scope: string, date: string, at: string) { this.snapshots.get(`${scope}:${date}`)!.queuedAt ??= at; }
  async exclusive<T>(scope: string, run: (repository: QaReportRepository) => Promise<T>): Promise<T | undefined> {
    if (this.busy.has(scope)) return undefined;
    this.busy.add(scope);
    try { return await run(this); } finally { this.busy.delete(scope); }
  }
}

interface Database extends SqlExecutor { withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }

export class PostgresQaReportRepository implements QaReportRepository {
  constructor(private readonly database: Database, private readonly client: SqlExecutor = database) {}
  async get(scope: string, date: string) {
    return (await this.client.query<{ snapshot: QaSnapshot }>(
      "SELECT snapshot FROM qa_daily_snapshots WHERE scope = $1 AND report_date = $2", [scope, date])).rows[0]?.snapshot;
  }
  async list(scope: string): Promise<QaSnapshotIndex[]> {
    return (await this.client.query<{ item: QaSnapshotIndex }>(`SELECT jsonb_build_object(
      'date', report_date, 'collectedAt', snapshot->>'collectedAt', 'totals', snapshot->'digest'->'totals',
      'backlog', snapshot->'digest'->'backlog', 'queuedAt', snapshot->>'queuedAt') AS item
      FROM qa_daily_snapshots WHERE scope = $1 ORDER BY report_date DESC LIMIT 90`, [scope])).rows.map(row => row.item);
  }
  async baseline(scope: string) {
    return (await this.client.query<{ baseline: QaBaseline }>(
      "SELECT baseline FROM qa_report_baselines WHERE scope = $1", [scope])).rows[0]?.baseline;
  }
  async previousReport(scope: string, before: string) {
    return (await this.client.query<{ snapshot: QaSnapshot }>(`SELECT snapshot FROM qa_daily_snapshots
      WHERE scope = $1 AND report_date < $2 AND snapshot ? 'queuedAt' ORDER BY report_date DESC LIMIT 1`, [scope, before])).rows[0]?.snapshot;
  }
  async insert(snapshot: QaSnapshot) {
    // A single statement commits the complete snapshot and its initial backlog atomically.
    await this.client.query(`WITH saved AS (
      INSERT INTO qa_daily_snapshots (scope, report_date, snapshot) VALUES ($1, $2, $3::jsonb)
      ON CONFLICT DO NOTHING RETURNING scope)
      INSERT INTO qa_report_baselines (scope, baseline) SELECT scope, $4::jsonb FROM saved ON CONFLICT DO NOTHING`,
    [snapshot.scope, snapshot.date, JSON.stringify(snapshot), JSON.stringify(initialBaseline(snapshot))]);
    await this.client.query("DELETE FROM qa_daily_snapshots WHERE report_date < $1", [previousDate(snapshot.date, 89)]);
  }
  async freezeEvent(scope: string, date: string, event: DomainEvent<QaDigest>) {
    await this.client.query(`UPDATE qa_daily_snapshots SET snapshot = snapshot || jsonb_build_object('event', $3::jsonb, 'digest', $4::jsonb)
      WHERE scope = $1 AND report_date = $2 AND NOT snapshot ? 'event'`, [scope, date, JSON.stringify(event), JSON.stringify(event.payload)]);
  }
  async markQueued(scope: string, date: string, at: string) {
    await this.client.query(`UPDATE qa_daily_snapshots SET snapshot = snapshot || jsonb_build_object('queuedAt', $3::text)
      WHERE scope = $1 AND report_date = $2 AND NOT snapshot ? 'queuedAt'`, [scope, date, at]);
  }
  exclusive<T>(scope: string, run: (repository: QaReportRepository) => Promise<T>): Promise<T | undefined> {
    return this.database.withConnection(async client => {
      const key = `qa-report:${scope}`;
      const result = await client.query<{ acquired: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS acquired", [key]);
      if (!result.rows[0]?.acquired) return undefined;
      try { return await run(new PostgresQaReportRepository(this.database, client)); }
      finally { await client.query("SELECT pg_advisory_unlock(hashtext($1))", [key]); }
    });
  }
}
