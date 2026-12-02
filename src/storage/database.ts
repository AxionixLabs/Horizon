import { Pool, type QueryResult, type QueryResultRow } from "pg";

// Append-only migration 14. Deployment applies deploy/sql/zentao-submissions.sql;
// application startup continues to perform no DDL.
export const SUBMISSION_MIGRATION = { version: 14, sql: `
CREATE TABLE IF NOT EXISTS zentao_log_submissions (
  id text PRIMARY KEY,
  version bigint NOT NULL DEFAULT 0,
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zentao_log_submissions_pending_idx ON zentao_log_submissions (id)
  WHERE record->>'status' IN ('queued', 'analyzing', 'creating_bug');
` } as const;

// JSON data backfill only; no schema or application-startup DDL change.
export const PROJECT_BUSINESS_MIGRATION = { version: 15, sql: `
UPDATE release_testing_projects
SET data = jsonb_set(data, '{business}', '"app"'::jsonb)
WHERE data->>'business' IS NULL;
` } as const;

export interface SqlExecutor {
  query<Row extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

export class PostgresDatabase implements SqlExecutor {
  private readonly pool: Pool;
  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 5_000 });
    this.pool.on("error", (error) => {
      console.error(JSON.stringify({ event: "storage.postgres.error", error: error.message }));
    });
  }

  initialize(): Promise<void> {
    return Promise.resolve();
  }


  async query<Row extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<QueryResult<Row>> {
    await this.initialize();
    return this.pool.query<Row>(text, values);
  }

  async status(): Promise<{ driver: "postgres"; ready: true; serverTime: string }> {
    const result = await this.query<{ server_time: Date }>("SELECT now() AS server_time");
    return { driver: "postgres", ready: true, serverTime: result.rows[0]!.server_time.toISOString() };
  }

  /** Remove completed operational records while retaining the audit and report history windows. */
  async cleanupRetention(): Promise<void> {
    await this.initialize();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`DELETE FROM notification_deliveries
        WHERE task_id IN (
          SELECT id FROM notification_tasks
          WHERE status IN ('sent', 'skipped', 'cancelled', 'failed')
            AND completed_at < now() - interval '180 days'
        )`);
      await client.query(`DELETE FROM notification_tasks
        WHERE status IN ('sent', 'skipped', 'cancelled', 'failed')
          AND completed_at < now() - interval '180 days'`);
      await client.query("DELETE FROM domain_events WHERE created_at < now() - interval '365 days'");
      await client.query("DELETE FROM agent_runs WHERE status NOT IN ('queued', 'running') AND updated_at < now() - interval '180 days'");
      await client.query("DELETE FROM zentao_statistics_runs WHERE report_date < to_char(now() AT TIME ZONE 'Asia/Shanghai' - interval '365 days', 'YYYY-MM-DD')");
      await client.query("DELETE FROM relay_leases WHERE leased_until < now() - interval '1 day'");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> {
    await this.initialize();
    const client = await this.pool.connect();
    let failed = false;
    try { return await run(client); }
    catch (error) { failed = true; throw error; }
    finally { client.release(failed); }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Deployment-only migration; initialize() never applies DDL. */
export const OVERTIME_MIGRATION = { version: 16, sql: `
CREATE TABLE IF NOT EXISTS overtime_records (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  record_date date NOT NULL CHECK (record_date BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
  data jsonb NOT NULL,
  CONSTRAINT overtime_identity CHECK (data->>'id' = id::text AND data->>'personId' = owner_id AND data->>'date' = record_date::text),
  CONSTRAINT overtime_revision CHECK ((data->>'revision')::integer > 0)
);
CREATE INDEX IF NOT EXISTS overtime_records_owner_date ON overtime_records(owner_id, record_date);
CREATE INDEX IF NOT EXISTS overtime_records_date ON overtime_records(record_date);
` } as const;
