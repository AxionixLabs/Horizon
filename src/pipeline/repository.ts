import type { DomainEvent } from "../events/types.js";
import type { PipelineFailurePayload } from "../events/pipeline.js";
import type { SqlExecutor } from "../storage/database.js";
import { acquireDatabaseLease, type LeaseDatabase } from "../storage/lease.js";
import type { FailureEvidence } from "./evidence.js";

export interface PipelineState {
  evidence: Record<string, FailureEvidence>;
  event?: DomainEvent<PipelineFailurePayload>;
  frozen?: DomainEvent<PipelineFailurePayload>;
  deadline?: number;
  nextAttemptAt?: number;
  completedAt?: string;
}
export interface PipelineSession { state: PipelineState; save(state: PipelineState): Promise<void> }
export interface PipelineRepository {
  read(key: string): Promise<PipelineState | undefined>;
  pending(now: number): Promise<string[]>;
  pendingCount(): Promise<number>;
  exclusive<T>(key: string, run: (session: PipelineSession) => Promise<T>): Promise<T | undefined>;
}

export class InMemoryPipelineRepository implements PipelineRepository {
  private states = new Map<string, PipelineState>();
  private locks = new Map<string, Promise<unknown>>();
  async read(key: string) { return structuredClone(this.states.get(key)); }
  async pending(now: number) {
    return [...this.states].filter(([, s]) => s.event && !s.completedAt && (s.nextAttemptAt ?? 0) <= now).map(([key]) => key).slice(0, 100);
  }
  async pendingCount() { return [...this.states.values()].filter(state => state.event && !state.completedAt).length; }
  async exclusive<T>(key: string, run: (session: PipelineSession) => Promise<T>): Promise<T | undefined> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const active = previous.catch(() => undefined).then(async () => run({ state: await this.read(key) ?? { evidence: {} },
      save: async state => { this.states.set(key, structuredClone(state)); } }));
    this.locks.set(key, active);
    try { return await active; }
    finally { if (this.locks.get(key) === active) this.locks.delete(key); }
  }
}

interface Database extends LeaseDatabase {}
async function read(client: SqlExecutor, key: string): Promise<PipelineState | undefined> {
  return (await client.query<{ state: PipelineState }>("SELECT state FROM pipeline_evidence_state WHERE source_key = $1", [key])).rows[0]?.state;
}
export class PostgresPipelineRepository implements PipelineRepository {
  constructor(private readonly database: Database) {}
  read(key: string) { return read(this.database, key); }
  async pendingCount() {
    const result = await this.database.query<{ count: string }>("SELECT count(*) FROM pipeline_evidence_state WHERE state ? 'event' AND NOT state ? 'completedAt'");
    return Number(result.rows[0]!.count);
  }
  async pending(now: number) {
    return (await this.database.query<{ source_key: string }>(`SELECT source_key FROM pipeline_evidence_state
      WHERE state ? 'event' AND NOT state ? 'completedAt' AND COALESCE((state->>'nextAttemptAt')::bigint, 0) <= $1
      ORDER BY updated_at LIMIT 100`, [now])).rows.map(row => row.source_key);
  }
  async exclusive<T>(key: string, run: (session: PipelineSession) => Promise<T>): Promise<T | undefined> {
    const lease = await acquireDatabaseLease(this.database, `pipeline-evidence:${key}`, 10 * 60 * 1000, 30_000);
    if (!lease) return undefined;
    try {
      return await run({ state: await read(this.database, key) ?? { evidence: {} }, save: async state => {
        if (!await lease.renew()) throw new Error("Pipeline evidence lease expired");
        await this.database.query(`INSERT INTO pipeline_evidence_state (source_key, state) VALUES ($1, $2::jsonb)
          ON CONFLICT (source_key) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`, [key, JSON.stringify(state)]);
      } });
    } finally { await lease.release(); }
  }
}
