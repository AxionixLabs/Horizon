-- Migration 20: link new task IDs for reporting only. The task and its attempts stay independent.
BEGIN;
ALTER TABLE zentao_submission_stats
  ADD COLUMN IF NOT EXISTS group_id text,
  ADD COLUMN IF NOT EXISTS restart_reason text,
  ADD COLUMN IF NOT EXISTS restart_key text,
  ADD COLUMN IF NOT EXISTS group_product_id text;

CREATE INDEX IF NOT EXISTS zentao_stats_restart_idx
  ON zentao_submission_stats (restart_key, received_at DESC, submission_id DESC)
  WHERE restart_key IS NOT NULL;

CREATE OR REPLACE FUNCTION zentao_assign_group(task_id text, task jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
  prior zentao_submission_stats;
  key_value text;
  product text;
  account text;
  reason text;
  ended timestamptz;
BEGIN
  SELECT * INTO r FROM jsonb_to_record(task) AS fields(
    "receivedAt" timestamptz, "previousSubmissionId" text, source jsonb,
    submitter jsonb, sha256 text, precondition jsonb);
  product := nullif(r.source->>'productID', '');
  account := nullif(r.submitter->>'account', '');
  IF account IS NOT NULL AND product IS NOT NULL THEN
    IF r.sha256 ~ '^[a-f0-9]{64}$' THEN
      key_value := encode(sha256(convert_to(jsonb_build_array(account, product, r.sha256,
        r.source->>'os', r.source->>'templateId', r.source->>'templateName', r.precondition)::text, 'UTF8')), 'hex');
    END IF;
    IF r."previousSubmissionId" IS NOT NULL THEN
      SELECT * INTO prior FROM zentao_submission_stats
        WHERE submission_id = r."previousSubmissionId" AND group_product_id = product
          AND detail->>'submitterAccount' = account AND received_at < r."receivedAt";
    ELSIF key_value IS NOT NULL THEN
      -- The most recent matching task is a boundary, even if it succeeded.
      SELECT * INTO prior FROM zentao_submission_stats
        WHERE restart_key = key_value AND received_at < r."receivedAt"
        ORDER BY received_at DESC, submission_id DESC LIMIT 1;
    END IF;
    IF prior.detail->>'status' = '失败' THEN
      ended := prior.completed_at;
      reason := 'failed';
    ELSIF prior.detail->>'status' IN ('待确认','已过期') THEN
      ended := prior.expires_at;
      IF ended IS NULL THEN
        SELECT (record->>'analysisExpiresAt')::timestamptz INTO ended
          FROM zentao_log_submissions WHERE id = prior.submission_id;
      END IF;
      reason := 'expired';
    END IF;
    IF ended IS NULL OR ended > r."receivedAt" OR ended < r."receivedAt" - interval '24 hours' THEN
      reason := NULL;
    END IF;
  END IF;
  UPDATE zentao_submission_stats SET restart_key = key_value, group_product_id = product,
    group_id = CASE WHEN reason IS NULL THEN task_id ELSE coalesce(prior.group_id, prior.submission_id) END,
    restart_reason = reason
    WHERE submission_id = task_id AND group_id IS NULL;
END;
$$;

-- PostgreSQL fires same-event triggers alphabetically, after zentao_sync_stats_on_write.
CREATE OR REPLACE FUNCTION zentao_track_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM zentao_assign_group(NEW.id, NEW.record);
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER zentao_track_group_on_insert AFTER INSERT
  ON zentao_log_submissions FOR EACH ROW EXECUTE FUNCTION zentao_track_group();
COMMIT;

-- Backfill in chronological order without replaying any workflow.
DO $$
DECLARE
  task_id text;
BEGIN
  UPDATE zentao_submission_stats SET group_id = submission_id
    WHERE group_id IS NULL AND detail->>'submitterAccount' IS NULL;
  FOR task_id IN SELECT submission_id FROM zentao_submission_stats WHERE group_id IS NULL
    ORDER BY received_at, submission_id
  LOOP
    PERFORM zentao_assign_group(id, record) FROM zentao_log_submissions WHERE id = task_id;
  END LOOP;
END;
$$;
