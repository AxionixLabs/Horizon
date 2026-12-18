-- 2026-12-18 v1: Shared Iris one-click analysis configuration, no provider credentials.
CREATE TABLE IF NOT EXISTS iris_ai_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL CHECK (revision > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
