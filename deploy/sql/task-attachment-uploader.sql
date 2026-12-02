-- Migration 18: persist the authenticated uploader identity as an upload-time snapshot.
-- Run before activating application code that reads uploaded_by; safe to run again.
BEGIN;
ALTER TABLE release_testing_attachments ADD COLUMN IF NOT EXISTS uploaded_by jsonb;
COMMIT;
