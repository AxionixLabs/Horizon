BEGIN;

CREATE TABLE IF NOT EXISTS phone_loan_assets (
  id text PRIMARY KEY,
  version integer NOT NULL CHECK (version > 0),
  record jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS phone_loan_actions (
  asset_id text NOT NULL REFERENCES phone_loan_assets(id),
  version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('create', 'import', 'edit', 'borrow', 'return')),
  actor_id text NOT NULL,
  action_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, version)
);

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

COMMIT;
