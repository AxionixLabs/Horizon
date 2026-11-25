-- Apply before deploying password reset support; existing accounts keep their passwords.
BEGIN;
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS password_change_required boolean NOT NULL DEFAULT false;
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS password_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS auth_password_resets (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  created_at timestamptz NOT NULL,
  record jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_password_resets_user_idx ON auth_password_resets(user_id, created_at);
COMMIT;
