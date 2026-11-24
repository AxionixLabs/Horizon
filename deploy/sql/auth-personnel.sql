-- Run once after auth.sql, before deploying personnel-linked platform accounts.
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS personnel_user_id text;
CREATE UNIQUE INDEX IF NOT EXISTS auth_users_personnel_user_idx
  ON auth_users (personnel_user_id) WHERE personnel_user_id IS NOT NULL;
