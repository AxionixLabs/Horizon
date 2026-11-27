-- Migration 15: assign existing unclassified projects to App.
-- Safe to repeat; explicitly configured categories are preserved.
BEGIN;
UPDATE release_testing_projects
SET data = jsonb_set(data, '{business}', '"app"'::jsonb)
WHERE data->>'business' IS NULL;
COMMIT;
