-- AI work framework schema v1 (2026-12-02).
-- Apply explicitly before enabling a workflow host. No business data or permissions are seeded.
BEGIN;
CREATE TABLE IF NOT EXISTS workflow_runs (
  id uuid PRIMARY KEY,
  owner_kind text NOT NULL CHECK (owner_kind IN ('user', 'service')),
  owner_id text NOT NULL,
  key_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','collecting','generating','awaiting-approval','approved','executing','succeeded','failed','cancelled','needs-review')),
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  data jsonb NOT NULL,
  UNIQUE (owner_kind,owner_id,key_hash),
  CONSTRAINT workflow_identity CHECK ((
    data->>'id' = id::text AND data->'owner'->>'kind' = owner_kind AND data->'owner'->>'id' = owner_id
    AND data->>'keyHash' = key_hash AND data->>'status' = status AND (data->>'revision')::integer = revision
  ) IS TRUE)
);
CREATE INDEX IF NOT EXISTS workflow_runs_owner ON workflow_runs(owner_kind,owner_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS workflow_runs_pending ON workflow_runs(created_at,id)
  WHERE status IN ('queued','collecting','generating','approved','executing');
COMMIT;
