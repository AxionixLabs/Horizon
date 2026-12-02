-- AI capability prompts v2 (2026-12-02).
-- Extend existing installations without changing their switches or revisions.
BEGIN;
ALTER TABLE ai_capability_settings ADD COLUMN IF NOT EXISTS prompt text NOT NULL DEFAULT '' CHECK (char_length(prompt) <= 8000);
COMMIT;
