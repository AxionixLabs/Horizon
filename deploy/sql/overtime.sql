-- Migration 16: durable overtime records. Execute once before activating the module.
-- No seed records, permission grants or changes to existing business tables.
BEGIN;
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
COMMIT;
