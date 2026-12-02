import type { SqlExecutor } from "../storage/database.js";
import type { Identity, WorkRun } from "./types.js";
import { WorkflowError } from "./types.js";

export interface RunPage { owner: Identity; before?: { createdAt: string; id: string }; limit: number; }
export interface WorkflowRepository {
  create(run: WorkRun, maxPending: number): Promise<{ run: WorkRun; created: boolean }>;
  get(id: string): Promise<WorkRun | undefined>;
  findRequest(owner: Identity, keyHash: string): Promise<WorkRun | undefined>;
  list(page: RunPage): Promise<WorkRun[]>;
  replace(run: WorkRun, expectedRevision: number): Promise<boolean>;
  runnable(now: string, limit: number, workflowIds?: readonly string[]): Promise<WorkRun[]>;
}
const pending = (run: WorkRun) => ["queued", "collecting", "generating", "awaiting-approval", "approved", "executing"].includes(run.status);
const sameOwner = (a: Identity, b: Identity) => a.kind === b.kind && a.id === b.id;
const runnable = (run: WorkRun, now: string) => pending(run) && run.status !== "awaiting-approval" && (!run.lease || run.lease.until <= now);
function limit(value: number) { if (!Number.isInteger(value) || value < 1 || value > 100) throw new WorkflowError("invalid_limit"); return value; }
function sameIdentity(run: WorkRun, current: WorkRun) {
  return sameOwner(run.owner, current.owner) && run.keyHash === current.keyHash
    && run.requestHash === current.requestHash && run.workflowId === current.workflowId && run.workflowVersion === current.workflowVersion
    && run.createdAt === current.createdAt;
}
export class InMemoryWorkflowRepository implements WorkflowRepository {
  private readonly records = new Map<string, WorkRun>();
  async create(run: WorkRun, maxPending: number) {
    const previous = [...this.records.values()].find(value => sameOwner(run.owner, value.owner) && run.keyHash === value.keyHash);
    if (previous) {
      if (previous.requestHash !== run.requestHash) throw new WorkflowError("idempotency_conflict", 409);
      return { run: structuredClone(previous), created: false };
    }
    if ([...this.records.values()].filter(pending).length >= maxPending) throw new WorkflowError("queue_full", 429);
    if (this.records.has(run.id)) throw new WorkflowError("duplicate_run", 409);
    this.records.set(run.id, structuredClone(run));
    return { run: structuredClone(run), created: true };
  }
  async get(id: string) { return structuredClone(this.records.get(id)); }
  async findRequest(owner: Identity, keyHash: string) { return structuredClone([...this.records.values()].find(run => sameOwner(run.owner, owner) && run.keyHash === keyHash)); }
  async list(page: RunPage) {
    return structuredClone([...this.records.values()].filter(run => sameOwner(run.owner, page.owner) && (!page.before
      || run.createdAt < page.before.createdAt || (run.createdAt === page.before.createdAt && run.id < page.before.id)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(0, limit(page.limit)));
  }
  async replace(run: WorkRun, expectedRevision: number) {
    const current = this.records.get(run.id);
    if (run.revision !== expectedRevision + 1) throw new WorkflowError("invalid_replacement");
    if (!current || current.revision !== expectedRevision || !sameIdentity(run, current)) return false;
    this.records.set(run.id, structuredClone(run));
    return true;
  }
  async runnable(now: string, count: number, workflowIds?: readonly string[]) {
    return structuredClone([...this.records.values()].filter(run => runnable(run, now) && (!workflowIds || workflowIds.includes(run.workflowId))).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).slice(0, limit(count)));
  }
}

interface Database extends SqlExecutor { withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T>; }
export class PostgresWorkflowRepository implements WorkflowRepository {
  constructor(private readonly database: Database) {}
  async create(run: WorkRun, maxPending: number) {
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('workflows-admission-v1'))");
        const existing = await client.query<{ data: WorkRun }>("SELECT data FROM workflow_runs WHERE owner_kind=$1 AND owner_id=$2 AND key_hash=$3", [run.owner.kind, run.owner.id, run.keyHash]);
        const previous = existing.rows[0]?.data;
        if (previous && previous.requestHash !== run.requestHash) throw new WorkflowError("idempotency_conflict", 409);
        if (!previous) {
          const count = await client.query<{ count: number }>("SELECT count(*)::integer AS count FROM workflow_runs WHERE status IN ('queued','collecting','generating','awaiting-approval','approved','executing')");
          if (count.rows[0]!.count >= maxPending) throw new WorkflowError("queue_full", 429);
          await client.query(`INSERT INTO workflow_runs (id,owner_kind,owner_id,key_hash,status,revision,created_at,updated_at,data)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`, [run.id, run.owner.kind, run.owner.id, run.keyHash, run.status, run.revision, run.createdAt, run.updatedAt, JSON.stringify(run)]);
        }
        await client.query("COMMIT");
        return { run: previous ?? structuredClone(run), created: !previous };
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    });
  }
  async get(id: string) {
    return (await this.database.query<{ data: WorkRun }>("SELECT data FROM workflow_runs WHERE id=$1", [id])).rows[0]?.data;
  }
  async findRequest(owner: Identity, keyHash: string) {
    return (await this.database.query<{ data: WorkRun }>("SELECT data FROM workflow_runs WHERE owner_kind=$1 AND owner_id=$2 AND key_hash=$3", [owner.kind, owner.id, keyHash])).rows[0]?.data;
  }
  async list(page: RunPage) {
    return (await this.database.query<{ data: WorkRun }>(`SELECT data FROM workflow_runs WHERE owner_kind=$1 AND owner_id=$2
      AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid)) ORDER BY created_at DESC,id DESC LIMIT $5`,
    [page.owner.kind, page.owner.id, page.before?.createdAt ?? null, page.before?.id ?? null, limit(page.limit)])).rows.map(row => row.data);
  }
  async replace(run: WorkRun, expectedRevision: number) {
    if (run.revision !== expectedRevision + 1) throw new WorkflowError("invalid_replacement");
    const result = await this.database.query(`UPDATE workflow_runs SET status=$3,revision=$4,updated_at=$5,data=$6::jsonb
      WHERE id=$1 AND revision=$2 AND owner_kind=$7 AND owner_id=$8 AND key_hash=$9
        AND data->>'requestHash'=$10 AND data->>'workflowId'=$11 AND data->>'workflowVersion'=$12 AND created_at=$13::timestamptz`,
    [run.id, expectedRevision, run.status, run.revision, run.updatedAt, JSON.stringify(run), run.owner.kind, run.owner.id, run.keyHash, run.requestHash, run.workflowId, run.workflowVersion, run.createdAt]);
    return Boolean(result.rowCount);
  }
  async runnable(now: string, count: number, workflowIds?: readonly string[]) {
    return (await this.database.query<{ data: WorkRun }>(`SELECT data FROM workflow_runs
      WHERE status IN ('queued','collecting','generating','approved','executing')
        AND ($3::text[] IS NULL OR data->>'workflowId'=ANY($3::text[]))
        AND (data->'lease' IS NULL OR (data->'lease'->>'until')::timestamptz <= $1::timestamptz)
      ORDER BY created_at,id LIMIT $2`, [now, limit(count), workflowIds ?? null])).rows.map(row => row.data);
  }
}
