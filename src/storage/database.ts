import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

export interface SqlExecutor {
  query<Row extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS domain_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  source text NOT NULL,
  occurred_at timestamptz NOT NULL,
  repository text,
  branch text,
  actor text,
  commit_sha text,
  dedup_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS domain_events_occurred_at_idx ON domain_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS domain_events_type_source_idx ON domain_events (type, source);

CREATE TABLE IF NOT EXISTS notification_tasks (
  id text PRIMARY KEY,
  event_id text NOT NULL,
  rule_id text NOT NULL,
  channel text NOT NULL,
  task jsonb NOT NULL,
  dedup_key text NOT NULL,
  status text NOT NULL,
  queue_job_id text,
  attempts_made integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL,
  queued_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_tasks_status_updated_idx ON notification_tasks (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS notification_tasks_event_idx ON notification_tasks (event_id);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id bigserial PRIMARY KEY,
  task_id text NOT NULL REFERENCES notification_tasks(id) ON DELETE CASCADE,
  attempt integer NOT NULL,
  status text NOT NULL,
  error text,
  result jsonb NOT NULL,
  recorded_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS notification_deliveries_task_idx ON notification_deliveries (task_id, attempt DESC);

CREATE TABLE IF NOT EXISTS test_runs (
  id text PRIMARY KEY,
  external_id text NOT NULL,
  project text NOT NULL,
  source text NOT NULL,
  status text NOT NULL,
  repository text,
  branch text,
  completed_at timestamptz NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, project, external_id)
);
CREATE INDEX IF NOT EXISTS test_runs_completed_at_idx ON test_runs (completed_at DESC);
CREATE INDEX IF NOT EXISTS test_runs_filter_idx ON test_runs (project, repository, branch, status);
`;

const MIGRATIONS = [{ version: 1, sql: SCHEMA_SQL }, { version: 2, sql: `
CREATE TABLE IF NOT EXISTS web_task_sync_state (
  source_key text PRIMARY KEY,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);` }, { version: 3, sql: `
CREATE TABLE IF NOT EXISTS pipeline_evidence_state (
  source_key text PRIMARY KEY,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pipeline_evidence_pending_idx ON pipeline_evidence_state (updated_at)
  WHERE state ? 'event' AND NOT state ? 'completedAt';` }, { version: 4, sql: `
CREATE TABLE IF NOT EXISTS qa_daily_snapshots (
  scope text NOT NULL,
  report_date text NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (scope, report_date)
);
CREATE TABLE IF NOT EXISTS qa_report_baselines (
  scope text PRIMARY KEY,
  baseline jsonb NOT NULL
);` }, { version: 5, sql: `
ALTER TABLE notification_tasks ADD COLUMN IF NOT EXISTS skip_reason text;
CREATE INDEX IF NOT EXISTS notification_tasks_identity_idx ON notification_tasks (event_id, rule_id, channel);
UPDATE notification_tasks AS tasks SET skip_reason = (
  SELECT result->>'reason' FROM notification_deliveries WHERE task_id = tasks.id AND status = 'skipped'
  ORDER BY id DESC LIMIT 1
) WHERE status = 'skipped' AND skip_reason IS NULL;` }, { version: 6, sql: `
CREATE TABLE IF NOT EXISTS weekly_report_connections (
  id text PRIMARY KEY,
  name text NOT NULL,
  group_name text NOT NULL,
  position text NOT NULL,
  encrypted_url text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS weekly_report_connections_updated_idx ON weekly_report_connections (updated_at DESC);
CREATE TABLE IF NOT EXISTS weekly_report_runs (
  id text PRIMARY KEY,
  connection_id text NOT NULL REFERENCES weekly_report_connections(id) ON DELETE CASCADE,
  period_start text NOT NULL,
  period_end text NOT NULL,
  status text NOT NULL,
  preview jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  applied_at timestamptz
);
CREATE INDEX IF NOT EXISTS weekly_report_runs_connection_period_idx
  ON weekly_report_runs (connection_id, period_start, created_at DESC);` }, { version: 7, sql: `
CREATE TABLE IF NOT EXISTS relay_leases (
  lease_key text PRIMARY KEY,
  owner text NOT NULL,
  leased_until timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_leases_expiry_idx ON relay_leases (leased_until);
CREATE INDEX IF NOT EXISTS notification_tasks_completed_idx ON notification_tasks (completed_at)
  WHERE completed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS domain_events_created_at_idx ON domain_events (created_at);
CREATE INDEX IF NOT EXISTS weekly_report_runs_created_at_idx ON weekly_report_runs (created_at);` }, { version: 8, sql: `
CREATE TABLE IF NOT EXISTS zentao_statistics_runs (
  scope text NOT NULL,
  report_date text NOT NULL,
  state jsonb NOT NULL,
  PRIMARY KEY (scope, report_date)
);` }, { version: 9, sql: `
CREATE TABLE IF NOT EXISTS zentao_webhook_events (
  event_id text PRIMARY KEY,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zentao_webhook_pending_idx ON zentao_webhook_events (updated_at)
  WHERE NOT state ? 'publishedAt' AND NOT state ? 'ignored';` }, { version: 10, sql: `
CREATE TABLE IF NOT EXISTS zentao_task_webhook_events (
  event_id text PRIMARY KEY,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zentao_task_webhook_pending_idx ON zentao_task_webhook_events (updated_at)
  WHERE NOT state ? 'publishedAt' AND NOT state ? 'ignored';` }, { version: 11, sql: `
CREATE TABLE IF NOT EXISTS agent_runs (
  id text PRIMARY KEY,
  client_id text NOT NULL,
  key_hash text NOT NULL,
  status text NOT NULL,
  data jsonb NOT NULL,
  owner text,
  leased_until timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (client_id, key_hash)
);
CREATE INDEX IF NOT EXISTS agent_runs_pending_idx ON agent_runs (created_at)
  WHERE status IN ('queued', 'running');` }, { version: 12, sql: `
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_failure_key text;
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_failure_started_at timestamptz;
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_failure_notified_at timestamptz;` }, { version: 13, sql: `
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_failure_final_notified_at timestamptz;
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_check_period_end text;
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_check_stage text;
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_check_status text;
ALTER TABLE weekly_report_connections ADD COLUMN IF NOT EXISTS mcp_checked_at timestamptz;` }, { version: 14, sql: `
CREATE TABLE IF NOT EXISTS release_testing_projects (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS release_testing_projects_updated_idx ON release_testing_projects (updated_at DESC);
CREATE TABLE IF NOT EXISTS release_testing_candidates (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES release_testing_projects(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS release_testing_candidates_project_idx ON release_testing_candidates (project_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS release_testing_evidence (
  id text PRIMARY KEY,
  candidate_id text NOT NULL REFERENCES release_testing_candidates(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS release_testing_evidence_candidate_idx ON release_testing_evidence (candidate_id, created_at DESC);` }, { version: 15, sql: `
DROP TABLE IF EXISTS zentao_task_webhook_events;` }, { version: 16, sql: `
CREATE TABLE IF NOT EXISTS release_testing_settings (
  key text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL
);` }, { version: 17, sql: `
CREATE TABLE IF NOT EXISTS release_artifacts (
  id text PRIMARY KEY,
  project text NOT NULL,
  channel text NOT NULL,
  sha256 text NOT NULL,
  uploaded_at timestamptz NOT NULL,
  data jsonb NOT NULL,
  UNIQUE (project, channel, sha256)
);
CREATE INDEX IF NOT EXISTS release_artifacts_scope_idx ON release_artifacts (project, channel, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS release_artifacts_uploaded_idx ON release_artifacts (uploaded_at DESC);` }, { version: 18, sql: `
UPDATE release_testing_projects SET data = data - 'kind' WHERE data ? 'kind';
UPDATE release_testing_candidates SET data = data - 'kind' WHERE data ? 'kind';` }, { version: 19, sql: `
CREATE TABLE IF NOT EXISTS release_testing_attachments (
  id text PRIMARY KEY,
  candidate_id text NOT NULL REFERENCES release_testing_candidates(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  media_type text NOT NULL,
  size integer NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS release_testing_attachments_candidate_idx ON release_testing_attachments (candidate_id, created_at DESC);` }];

async function migrate(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_lock(hashtext('relayhub-schema-v1'))");
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const result = await client.query<{ version: number }>("SELECT version FROM schema_migrations");
    const applied = new Set(result.rows.map((row) => row.version));
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      try {
        await client.query("BEGIN");
        await client.query(migration.sql);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [migration.version]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('relayhub-schema-v1'))");
  }
}

export class PostgresDatabase implements SqlExecutor {
  private readonly pool: Pool;
  private initialization?: Promise<void>;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 5_000 });
    this.pool.on("error", (error) => {
      console.error(JSON.stringify({ event: "storage.postgres.error", error: error.message }));
    });
  }

  initialize(): Promise<void> {
    this.initialization ??= this.runMigrations();
    return this.initialization;
  }

  private async runMigrations(): Promise<void> {
    const client = await this.pool.connect();
    try { await migrate(client); }
    finally { client.release(); }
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
      await client.query("DELETE FROM weekly_report_runs WHERE created_at < now() - interval '365 days'");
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
    await this.initialization?.catch(() => undefined);
    await this.pool.end();
  }
}
