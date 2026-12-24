-- Migration 19: keep Iris history independent of large attachment payloads.
BEGIN;
CREATE TABLE IF NOT EXISTS zentao_submission_stats (
  submission_id text PRIMARY KEY REFERENCES zentao_log_submissions(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL,
  submission_source text NOT NULL,
  expires_at timestamptz,
  os text,
  completed_at timestamptz,
  detail jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS zentao_submission_stats_time_idx
  ON zentao_submission_stats (received_at DESC, submission_id);
CREATE INDEX IF NOT EXISTS zentao_submission_stats_mode_time_idx
  ON zentao_submission_stats (submission_source, received_at DESC, submission_id);

-- Extract only named keys once. Never copy prompts, attachments, encrypted attempts or error messages.
CREATE OR REPLACE FUNCTION zentao_stats_row(task_id text, task jsonb)
RETURNS zentao_submission_stats LANGUAGE plpgsql AS $$
DECLARE
  s zentao_submission_stats;
  r record;
  account text;
  display_name text;
  created boolean;
  duration bigint;
  diagnostics jsonb;
  reanalyses integer;
BEGIN
  SELECT * INTO r FROM jsonb_to_record(task) AS fields(
    "receivedAt" text, "startedAt" text, "completedAt" text, "analysisExpiresAt" text,
    source jsonb, submitter jsonb, status text, "decisionStatus" text, echo boolean,
    analysis jsonb, outcome jsonb, attempts jsonb, failure jsonb);
  s.submission_id := task_id;
  s.received_at := coalesce(r."receivedAt"::timestamptz, 'epoch');
  s.completed_at := r."completedAt"::timestamptz;
  s.submission_source := coalesce(r.source->>'submissionSource', 'manual_review');
  s.os := r.source->>'os';
  IF r."decisionStatus" = 'awaiting_confirmation' THEN
    s.expires_at := r."analysisExpiresAt"::timestamptz;
  END IF;
  account := nullif(r.submitter->>'account', '');
  display_name := nullif(r.submitter->>'name', '');
  created := r.outcome->>'action' = 'create_bug' AND (r.outcome->>'bugId') IS NOT NULL;
  duration := round(1000 * extract(epoch FROM s.completed_at - coalesce(r."startedAt"::timestamptz, s.received_at)));
  SELECT count(*) FILTER (WHERE a->>'operation' = 'reanalyze' AND a->>'requestHash' IS DISTINCT FROM 'retry'),
    jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'attempt', a->'number', 'code', a#>'{failure,code}',
      'requestId', a#>'{failure,diagnostics,requestId}', 'httpStatus', a#>'{failure,diagnostics,httpStatus}',
      'networkCode', a#>'{failure,diagnostics,networkCode}', 'providerCode', a#>'{failure,diagnostics,providerCode}'
    ))) FILTER (WHERE jsonb_typeof(a#>'{failure,diagnostics}') = 'object')
  INTO reanalyses, diagnostics
  FROM jsonb_array_elements(coalesce(nullif(r.attempts, '[]'::jsonb),
    jsonb_build_array(jsonb_build_object('number', 1, 'failure', r.failure)))) a;
  s.detail := jsonb_strip_nulls(jsonb_build_object(
    'id', task_id, 'time', r."receivedAt", 'mode', s.submission_source,
    'submitterKey', coalesce('account:' || account, 'name:' || display_name, 'unknown'),
    'submitterAccount', account, 'submitterName', display_name,
    'project', coalesce(nullif(r.source->>'projectName',''), nullif(r.source->>'productName',''), '未识别项目'),
    'title', coalesce(r.analysis->>'title', ''), 'template', r.analysis->'projectTemplateApplied',
    'reanalysisCount', reanalyses, 'diagnostics', diagnostics,
    'bugId', CASE WHEN created THEN r.outcome->'bugId' END,
    'bugUrl', CASE WHEN created THEN split_part(split_part(r.outcome->>'bugUrl','?',1),'#',1) END
  )) || jsonb_build_object(
    'creationMode', CASE WHEN created THEN CASE WHEN r.echo IS FALSE THEN 'automatic' ELSE 'confirmed' END END,
    'duration', CASE WHEN duration >= 0 THEN duration END,
    'failure', CASE WHEN r.status = 'failed' THEN coalesce(r.failure->>'code','unknown') END,
    'creationFailed', coalesce(r.status = 'failed' AND r.failure->>'stage' = 'creation'
      AND r.failure->>'code' NOT IN ('outcome_unknown','CREATION_OUTCOME_UNKNOWN'), false),
    'status', CASE WHEN created THEN '已建单' WHEN r.status = 'failed' THEN '失败'
      WHEN r.outcome->>'action' = 'notify_dingtalk' THEN '转通知'
      WHEN r."decisionStatus" = 'expired' THEN '已过期'
      WHEN r."decisionStatus" = 'awaiting_confirmation' THEN '待确认'
      WHEN r.status = 'analyzed' THEN '已分析' ELSE '处理中' END
  );
  RETURN s;
END;
$$;

CREATE OR REPLACE FUNCTION zentao_sync_stats() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO zentao_submission_stats SELECT * FROM zentao_stats_row(NEW.id, NEW.record)
  ON CONFLICT (submission_id) DO UPDATE SET
    received_at = excluded.received_at, submission_source = excluded.submission_source,
    expires_at = excluded.expires_at, os = excluded.os, completed_at = excluded.completed_at,
    detail = excluded.detail;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER zentao_sync_stats_on_write AFTER INSERT OR UPDATE OF record
  ON zentao_log_submissions FOR EACH ROW EXECUTE FUNCTION zentao_sync_stats();
COMMIT;

-- Release the trigger installation lock before scanning. Concurrent writes win.
WITH missing AS MATERIALIZED (
  SELECT id, record FROM zentao_log_submissions t
  WHERE NOT EXISTS (SELECT 1 FROM zentao_submission_stats s WHERE s.submission_id = t.id)
  FOR KEY SHARE OF t
)
INSERT INTO zentao_submission_stats
SELECT s.* FROM missing t CROSS JOIN LATERAL zentao_stats_row(t.id, t.record) s
ON CONFLICT (submission_id) DO NOTHING;
