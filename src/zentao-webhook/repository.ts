import type { DomainEvent } from "../events/types.js";
import type { SqlExecutor } from "../storage/database.js";
import { acquireDatabaseLease, type LeaseDatabase } from "../storage/lease.js";
import type { BugCreatedPayload, BugOpenedHook } from "./payload.js";

export interface WebhookState {
  hook: BugOpenedHook;
  receivedAt: string;
  frozen?: DomainEvent<BugCreatedPayload>;
  publishedAt?: string;
  ignored?: boolean;
  attempts: number;
  nextAttemptAt?: number;
  lastError?: string;
}
export interface WebhookSession { state: WebhookState; save(state: WebhookState): Promise<void> }
export interface ZentaoWebhookRepository {
  accept(key: string, state: WebhookState): Promise<boolean>;
  read(key: string): Promise<WebhookState | undefined>;
  latestForBug(bugId: number, excludeKey?: string): Promise<WebhookState | undefined>;
  pending(now: number): Promise<string[]>;
  pendingCount(): Promise<number>;
  exclusive(key: string, run: (session: WebhookSession) => Promise<void>): Promise<void>;
}

export class InMemoryZentaoWebhookRepository implements ZentaoWebhookRepository {
  private states = new Map<string, WebhookState>();
  private locks = new Set<string>();
  async accept(key: string, state: WebhookState) {
    if (this.states.has(key)) return false;
    this.states.set(key, structuredClone(state));
    return true;
  }
  async read(key: string) { return structuredClone(this.states.get(key)); }
  async latestForBug(bugId: number, excludeKey?: string) {
    const candidates = [...this.states.entries()]
      .filter(([key, state]) => key !== excludeKey && state.frozen && state.hook.bugId === bugId)
      .sort(([, left], [, right]) => Date.parse(right.receivedAt) - Date.parse(left.receivedAt));
    return candidates[0] ? structuredClone(candidates[0][1]) : undefined;
  }
  async pending(now: number) {
    return [...this.states].filter(([, s]) => !s.publishedAt && !s.ignored && (s.nextAttemptAt ?? 0) <= now).map(([key]) => key).slice(0, 100);
  }
  async pendingCount() { return [...this.states.values()].filter(s => !s.publishedAt && !s.ignored).length; }
  async exclusive(key: string, run: (session: WebhookSession) => Promise<void>) {
    if (this.locks.has(key)) return;
    this.locks.add(key);
    try {
      const state = await this.read(key);
      if (state) await run({ state, save: async next => { this.states.set(key, structuredClone(next)); } });
    } finally { this.locks.delete(key); }
  }
}

async function read(client: SqlExecutor, key: string): Promise<WebhookState | undefined> {
  return (await client.query<{ state: WebhookState }>("SELECT state FROM zentao_webhook_events WHERE event_id = $1", [key])).rows[0]?.state;
}
export class PostgresZentaoWebhookRepository implements ZentaoWebhookRepository {
  constructor(private readonly database: LeaseDatabase) {}
  async accept(key: string, state: WebhookState) {
    const result = await this.database.query(`INSERT INTO zentao_webhook_events (event_id, state) VALUES ($1, $2::jsonb)
      ON CONFLICT (event_id) DO NOTHING`, [key, JSON.stringify(state)]);
    return Boolean(result.rowCount);
  }
  read(key: string) { return read(this.database, key); }
  async latestForBug(bugId: number, excludeKey?: string) {
    const values: unknown[] = [String(bugId)];
    const excluded = excludeKey ? " AND event_id <> $2" : "";
    if (excludeKey) values.push(excludeKey);
    return (await this.database.query<{ state: WebhookState }>(`SELECT state FROM zentao_webhook_events
      WHERE state ? 'frozen' AND state->'frozen'->'payload'->'bug'->>'id' = $1${excluded}
      ORDER BY updated_at DESC LIMIT 1`, values)).rows[0]?.state;
  }
  async pending(now: number) {
    return (await this.database.query<{ event_id: string }>(`SELECT event_id FROM zentao_webhook_events
      WHERE NOT state ? 'publishedAt' AND NOT state ? 'ignored' AND COALESCE((state->>'nextAttemptAt')::bigint, 0) <= $1
      ORDER BY updated_at LIMIT 100`, [now])).rows.map(row => row.event_id);
  }
  async pendingCount() {
    return Number((await this.database.query<{ count: string }>(`SELECT count(*) FROM zentao_webhook_events
      WHERE NOT state ? 'publishedAt' AND NOT state ? 'ignored'`)).rows[0]!.count);
  }
  async exclusive(key: string, run: (session: WebhookSession) => Promise<void>) {
    const lease = await acquireDatabaseLease(this.database, `zentao-webhook:${key}`, 5 * 60 * 1000);
    if (!lease) return;
    try {
      const state = await this.read(key);
      if (state) await run({ state, save: async next => {
        if (!await lease.renew()) throw new Error("ZenTao webhook lease expired");
        await this.database.query("UPDATE zentao_webhook_events SET state = $2::jsonb, updated_at = now() WHERE event_id = $1", [key, JSON.stringify(next)]);
      } });
    } finally { await lease.release(); }
  }
}
