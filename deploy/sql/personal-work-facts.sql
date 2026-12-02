-- Personal work facts read index v1 (2026-12-02). No historical attribution is inferred or backfilled.
BEGIN;
CREATE INDEX IF NOT EXISTS release_testing_evidence_personal_activity
  ON release_testing_evidence ((data->'activity'->'actor'->>'id'), created_at, id)
  WHERE data->>'kind'='task-change' AND data->'activity'->>'type' IN ('progress','advance');
COMMIT;
