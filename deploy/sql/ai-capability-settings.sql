-- AI capability settings v1 (2026-12-02).
-- Independent, opt-in business switches. Apply explicitly; startup performs no DDL or seeding.
BEGIN;
CREATE TABLE IF NOT EXISTS ai_capability_settings (
  id text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  revision integer NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
