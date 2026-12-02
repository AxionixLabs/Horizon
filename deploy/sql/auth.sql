-- Provision login, personnel-linked accounts, group permissions and password resets.
-- Safe to repeat on new or existing authentication tables; existing accounts are preserved.
BEGIN;
CREATE TABLE IF NOT EXISTS auth_users (
  id text PRIMARY KEY,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  roles text[] NOT NULL DEFAULT ARRAY['member']::text[],
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_groups (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_group_members (
  group_id text NOT NULL REFERENCES auth_groups(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS auth_group_permissions (
  group_id text NOT NULL REFERENCES auth_groups(id) ON DELETE CASCADE,
  permission text NOT NULL,
  PRIMARY KEY (group_id, permission)
);

ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS personnel_user_id text;
CREATE UNIQUE INDEX IF NOT EXISTS auth_users_personnel_user_idx
  ON auth_users (personnel_user_id) WHERE personnel_user_id IS NOT NULL;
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
