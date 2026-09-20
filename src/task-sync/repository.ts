import type { DomainEvent } from "../events/types.js";
import type { SqlExecutor } from "../storage/database.js";
import type { WebTaskBatch } from "./tasks.js";
import type { TaskSnapshot } from "./snapshot.js";

export interface SyncState {
  initializedAt: string;
  lastScannedAt: string;
  snapshots: Record<string, TaskSnapshot>;
  pending: DomainEvent<WebTaskBatch>[];
}
export interface SyncSession { state?: SyncState; save(state: SyncState): Promise<void> }
export interface WebTaskSyncRepository {
  read(sourceKey: string): Promise<SyncState | undefined>;
  exclusive<T>(sourceKey: string, run: (session: SyncSession) => Promise<T>): Promise<T | undefined>;
}

export class InMemoryWebTaskSyncRepository implements WebTaskSyncRepository {
  private states = new Map<string, SyncState>();
  private busy = new Set<string>();
  async read(key: string) { return structuredClone(this.states.get(key)); }
  async exclusive<T>(key: string, run: (session: SyncSession) => Promise<T>): Promise<T | undefined> {
    if (this.busy.has(key)) return undefined;
    this.busy.add(key);
    try { return await run({ state: await this.read(key), save: async state => { this.states.set(key, structuredClone(state)); } }); }
    finally { this.busy.delete(key); }
  }
}

interface Database extends SqlExecutor { withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }
async function readState(client: SqlExecutor, key: string): Promise<SyncState | undefined> {
  const result = await client.query<{ state: SyncState }>("SELECT state FROM web_task_sync_state WHERE source_key = $1", [key]);
  return result.rows[0]?.state;
}

export class PostgresWebTaskSyncRepository implements WebTaskSyncRepository {
  constructor(private readonly database: Database) {}
  read(key: string) { return readState(this.database, key); }
  async exclusive<T>(key: string, run: (session: SyncSession) => Promise<T>): Promise<T | undefined> {
    return this.database.withConnection(async client => {
      // A pinned connection keeps the session lock valid across the complete scan and outbox drain.
      const lockKey = `web-task-sync:${key}`;
      const lock = await client.query<{ acquired: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS acquired", [lockKey]);
      if (!lock.rows[0]?.acquired) return undefined;
      try {
        return await run({ state: await readState(client, key), save: async state => {
          await client.query(`INSERT INTO web_task_sync_state (source_key, state) VALUES ($1, $2::jsonb)
            ON CONFLICT (source_key) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`, [key, JSON.stringify(state)]);
        } });
      } finally { await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey]); }
    });
  }
}
