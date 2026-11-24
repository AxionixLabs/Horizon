-- Migration 14: durable submissions, queue entries and attempt history share an atomic row.
BEGIN;
CREATE TABLE IF NOT EXISTS zentao_log_submissions (
  id text PRIMARY KEY,
  version bigint NOT NULL DEFAULT 0,
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zentao_log_submissions_pending_idx ON zentao_log_submissions (id)
  WHERE record->>'status' IN ('queued', 'analyzing', 'creating_bug');
COMMIT;
