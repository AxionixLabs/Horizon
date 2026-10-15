import type { DomainEvent } from "../events/types.js";
import type { SqlExecutor } from "../storage/database.js";
import { acquireDatabaseLease, type LeaseDatabase } from "../storage/lease.js";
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

interface Database extends LeaseDatabase {}
async function readState(client: SqlExecutor, key: string): Promise<SyncState | undefined> {
  const result = await client.query<{ state: SyncState }>("SELECT state FROM web_task_sync_state WHERE source_key = $1", [key]);
  return result.rows[0]?.state;
}

export class PostgresWebTaskSyncRepository implements WebTaskSyncRepository {
  constructor(private readonly database: Database) {}
  read(key: string) { return readState(this.database, key); }
  async exclusive<T>(key: string, run: (session: SyncSession) => Promise<T>): Promise<T | undefined> {
    const lease = await acquireDatabaseLease(this.database, `web-task-sync:${key}`, 10 * 60 * 1000);
    if (!lease) return undefined;
    try {
      return await run({ state: await readState(this.database, key), save: async state => {
        if (!await lease.renew()) throw new Error("Web task sync lease expired");
        await this.database.query(`INSERT INTO web_task_sync_state (source_key, state) VALUES ($1, $2::jsonb)
          ON CONFLICT (source_key) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`, [key, JSON.stringify(state)]);
      } });
    } finally { await lease.release(); }
  }
}
