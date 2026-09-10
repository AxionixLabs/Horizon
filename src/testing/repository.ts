import type { QueryResultRow } from "pg";
import type { SqlExecutor } from "../storage/database.js";
import type { TestRun, TestRunQuery } from "./types.js";

export interface TestRunRepository {
  save(run: TestRun): Promise<void>;
  findById(id: string): Promise<TestRun | undefined>;
  query(filter: TestRunQuery): Promise<TestRun[]>;
}

export class InMemoryTestRunRepository implements TestRunRepository {
  private readonly runs = new Map<string, TestRun>();
  private readonly idsByExternalKey = new Map<string, string>();

  async save(run: TestRun): Promise<void> {
    const externalKey = `${run.source}\u0000${run.project}\u0000${run.externalId}`;
    const previous = this.runs.get(run.id);
    if (previous) this.idsByExternalKey.delete(`${previous.source}\u0000${previous.project}\u0000${previous.externalId}`);
    const existingId = this.idsByExternalKey.get(externalKey);
    if (existingId && existingId !== run.id) this.runs.delete(existingId);
    this.runs.set(run.id, structuredClone(run));
    this.idsByExternalKey.set(externalKey, run.id);
  }

  async findById(id: string): Promise<TestRun | undefined> {
    const run = this.runs.get(id);
    return run ? structuredClone(run) : undefined;
  }

  async query(filter: TestRunQuery): Promise<TestRun[]> {
    const limit = Math.max(1, Math.min(filter.limit ?? 20, 100));
    return [...this.runs.values()]
      .filter((run) => !filter.project || run.project === filter.project)
      .filter((run) => !filter.repository || run.repository === filter.repository)
      .filter((run) => !filter.branch || run.branch === filter.branch)
      .filter((run) => !filter.status || run.status === filter.status)
      .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt))
      .slice(0, limit)
      .map((run) => structuredClone(run));
  }
}

interface TestRunRow extends QueryResultRow {
  data: TestRun;
}

export class PostgresTestRunRepository implements TestRunRepository {
  constructor(private readonly database: SqlExecutor) {}

  async save(run: TestRun): Promise<void> {
    await this.database.query(
      `INSERT INTO test_runs
        (id, external_id, project, source, status, repository, branch, completed_at, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (source, project, external_id) DO UPDATE SET
         id = EXCLUDED.id,
         status = EXCLUDED.status,
         repository = EXCLUDED.repository,
         branch = EXCLUDED.branch,
         completed_at = EXCLUDED.completed_at,
         data = EXCLUDED.data,
         updated_at = now()`,
      [run.id, run.externalId, run.project, run.source, run.status, run.repository ?? null,
        run.branch ?? null, run.completedAt, JSON.stringify(run)],
    );
  }

  async findById(id: string): Promise<TestRun | undefined> {
    const result = await this.database.query<TestRunRow>("SELECT data FROM test_runs WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }

  async query(filter: TestRunQuery): Promise<TestRun[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown): void => {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    };
    if (filter.project) add("project", filter.project);
    if (filter.repository) add("repository", filter.repository);
    if (filter.branch) add("branch", filter.branch);
    if (filter.status) add("status", filter.status);
    values.push(Math.max(1, Math.min(filter.limit ?? 20, 100)));
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.database.query<TestRunRow>(
      `SELECT data FROM test_runs ${where} ORDER BY completed_at DESC LIMIT $${values.length}`,
      values,
    );
    return result.rows.map((row) => row.data);
  }
}
