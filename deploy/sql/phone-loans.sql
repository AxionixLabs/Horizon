BEGIN;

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

-- 允许延期操作写入资产审计记录，同时兼容已创建的旧表约束。
ALTER TABLE phone_loan_actions DROP CONSTRAINT IF EXISTS phone_loan_actions_kind_check;
ALTER TABLE phone_loan_actions
  ADD CONSTRAINT phone_loan_actions_kind_check
  CHECK (kind IN ('create', 'import', 'edit', 'borrow', 'return', 'extend'));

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

COMMIT;
