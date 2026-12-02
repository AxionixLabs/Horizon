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

// Deployment applies deploy/sql/phone-loans.sql.
export const PHONE_LOANS_MIGRATION = { version: 16, sql: `
CREATE TABLE IF NOT EXISTS phone_loan_assets (
  id text PRIMARY KEY,
  version integer NOT NULL CHECK (version > 0),
  record jsonb NOT NULL
);

CREATE SEQUENCE IF NOT EXISTS phone_loan_asset_id_seq;

CREATE UNIQUE INDEX IF NOT EXISTS phone_loan_assets_system_id_idx
  ON phone_loan_assets ((record->>'systemAssetId'));

CREATE TABLE IF NOT EXISTS phone_loan_actions (
  asset_id text NOT NULL REFERENCES phone_loan_assets(id),
  version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('create', 'import', 'edit', 'borrow', 'return')),
  actor_id text NOT NULL,
  action_date date NOT NULL,
  snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, version)
);

ALTER TABLE phone_loan_actions ADD COLUMN IF NOT EXISTS snapshot jsonb;

CREATE TABLE IF NOT EXISTS phone_loan_reminder_runs (
  run_date date PRIMARY KEY,
  event_count integer NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS phone_loan_outbox (
  id text PRIMARY KEY,
  event jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);

CREATE INDEX IF NOT EXISTS phone_loan_outbox_pending_idx ON phone_loan_outbox (created_at, id)
  WHERE dispatched_at IS NULL;

CREATE TABLE IF NOT EXISTS asset_notification_templates (
  template_key text PRIMARY KEY CHECK (template_key IN ('loan', 'overdue')),
  title text NOT NULL,
  body text NOT NULL,
  frequency_mode text NOT NULL DEFAULT 'off' CHECK (frequency_mode IN ('off', 'every_n', 'once', 'biweekly')),
  frequency_n integer NOT NULL DEFAULT 3 CHECK (frequency_n BETWEEN 1 AND 30),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL
);

-- 折叠迁移 16 前写入的 WIP 记录：补可读资产编号、把内测用途改名为 internalUse。
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT id FROM phone_loan_assets WHERE record->>'systemAssetId' IS NULL LOOP
    UPDATE phone_loan_assets
    SET record = jsonb_set(record, '{systemAssetId}',
      to_jsonb('AST-' || lpad(nextval('phone_loan_asset_id_seq')::text, 6, '0')))
    WHERE id = item.id;
  END LOOP;
END $$;

UPDATE phone_loan_assets
SET record = jsonb_set(record - 'purpose', '{internalUse}', record->'purpose')
WHERE record ? 'purpose' AND NOT record ? 'internalUse';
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
