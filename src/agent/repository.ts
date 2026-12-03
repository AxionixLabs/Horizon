import type { SqlExecutor } from "../storage/database.js";
import { AgentError, type AgentRun } from "./types.js";
import { PLATFORM_NAMESPACE } from "../branding.js";

export interface AgentRepository {
  create(run: AgentRun, maxPending: number): Promise<{ run: AgentRun; created: boolean }>;
  get(id: string): Promise<AgentRun | undefined>;
  claim(owner: string, leaseMs: number): Promise<AgentRun | undefined>;
  renew(id: string, owner: string, leaseMs: number): Promise<boolean>;
  save(run: AgentRun, owner: string): Promise<boolean>;
  cancel(id: string, clientId: string): Promise<AgentRun | undefined>;
}

const active = (run: AgentRun) => run.status === "queued" || run.status === "running";

export class InMemoryAgentRepository implements AgentRepository {
  private readonly runs = new Map<string, { data: AgentRun; owner?: string; leasedUntil: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  async create(run: AgentRun, maxPending: number) {
    const entries = [...this.runs.values()];
    const previous = entries.find(entry => entry.data.clientId === run.clientId && entry.data.keyHash === run.keyHash);
    if (previous) {
      if (previous.data.requestHash !== run.requestHash) throw new AgentError("idempotency_conflict", 409);
      return { run: structuredClone(previous.data), created: false };
    }
    if (entries.filter(entry => active(entry.data)).length >= maxPending) throw new AgentError("agent_queue_full", 429);
    this.runs.set(run.id, { data: structuredClone(run), leasedUntil: 0 });
    return { run: structuredClone(run), created: true };
  }
  async get(id: string) { return structuredClone(this.runs.get(id)?.data); }
  async claim(owner: string, leaseMs: number) {
    const entry = [...this.runs.values()].find(value => active(value.data) && value.leasedUntil <= this.now());
    if (!entry) return undefined;
    entry.owner = owner; entry.leasedUntil = this.now() + leaseMs;
    entry.data.status = "running"; entry.data.updatedAt = new Date(this.now()).toISOString();
    return structuredClone(entry.data);
  }
  async renew(id: string, owner: string, leaseMs: number) {
    const entry = this.runs.get(id);
    if (!entry || entry.owner !== owner || entry.data.status !== "running" || entry.leasedUntil <= this.now()) return false;
    entry.leasedUntil = this.now() + leaseMs;
    return true;
  }
  async save(run: AgentRun, owner: string) {
    const entry = this.runs.get(run.id);
    if (!entry || entry.owner !== owner || entry.data.status !== "running" || entry.leasedUntil <= this.now()) return false;
    entry.data = structuredClone(run);
    return true;
  }
  async cancel(id: string, clientId: string) {
    const entry = this.runs.get(id);
    if (!entry || entry.data.clientId !== clientId) return undefined;
    if (active(entry.data)) {
      entry.data.status = "cancelled"; entry.data.updatedAt = new Date(this.now()).toISOString();
      entry.owner = undefined; entry.leasedUntil = 0;
    }
    return structuredClone(entry.data);
  }
}

interface Database extends SqlExecutor { withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }

export class PostgresAgentRepository implements AgentRepository {
  constructor(private readonly database: Database) {}
  async create(run: AgentRun, maxPending: number) {
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        // Admission and idempotency are atomic across all API processes.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('${PLATFORM_NAMESPACE}-agent-admission'))`);
        const previous = await client.query<{ data: AgentRun }>(
          "SELECT data FROM agent_runs WHERE client_id = $1 AND key_hash = $2", [run.clientId, run.keyHash]);
        let result: { run: AgentRun; created: boolean };
        if (previous.rows[0]) {
          if (previous.rows[0].data.requestHash !== run.requestHash) throw new AgentError("idempotency_conflict", 409);
          result = { run: previous.rows[0].data, created: false };
        } else {
          const count = await client.query<{ count: number }>("SELECT count(*)::integer AS count FROM agent_runs WHERE status IN ('queued', 'running')");
          if (count.rows[0]!.count >= maxPending) throw new AgentError("agent_queue_full", 429);
          await client.query(`INSERT INTO agent_runs (id, client_id, key_hash, status, data, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6)`, [run.id, run.clientId, run.keyHash, run.status, JSON.stringify(run), run.createdAt]);
          result = { run, created: true };
        }
        await client.query("COMMIT");
        return result;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    });
  }
  async get(id: string) {
    const result = await this.database.query<{ data: AgentRun }>("SELECT data FROM agent_runs WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }
  async claim(owner: string, leaseMs: number) {
    const result = await this.database.query<{ data: AgentRun }>(`UPDATE agent_runs SET status = 'running', owner = $1,
      leased_until = now() + ($2::double precision * interval '1 millisecond'), updated_at = now(),
      data = jsonb_set(data, '{status}', '"running"'::jsonb)
      WHERE id = (SELECT id FROM agent_runs WHERE status IN ('queued', 'running')
        AND (leased_until IS NULL OR leased_until <= now()) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING data`, [owner, leaseMs]);
    return result.rows[0]?.data;
  }
  async renew(id: string, owner: string, leaseMs: number) {
    const result = await this.database.query(`UPDATE agent_runs SET leased_until = now() + ($3::double precision * interval '1 millisecond')
      WHERE id = $1 AND owner = $2 AND status = 'running' AND leased_until > now()`, [id, owner, leaseMs]);
    return Boolean(result.rowCount);
  }
  async save(run: AgentRun, owner: string) {
    const result = await this.database.query(`UPDATE agent_runs SET status = $3, data = $4::jsonb, updated_at = $5
      WHERE id = $1 AND owner = $2 AND status = 'running' AND leased_until > now()`,
    [run.id, owner, run.status, JSON.stringify(run), run.updatedAt]);
    return Boolean(result.rowCount);
  }
  async cancel(id: string, clientId: string) {
    await this.database.query(`UPDATE agent_runs SET status = 'cancelled', owner = NULL, leased_until = NULL, updated_at = now(),
      data = jsonb_set(jsonb_set(data, '{status}', '"cancelled"'::jsonb), '{updatedAt}', to_jsonb(now()))
      WHERE id = $1 AND client_id = $2 AND status IN ('queued', 'running')`, [id, clientId]);
    const run = await this.get(id);
    return run?.clientId === clientId ? run : undefined;
  }
}
