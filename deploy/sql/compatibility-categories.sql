-- Migration 17: separate browsers and remove overlapping Android tablet selections.
-- Stop application writers before applying. Frozen reports and enablement flags are untouched.
-- Safe to repeat: unchanged records keep their original revision.
BEGIN;
LOCK TABLE release_testing_settings, release_testing_candidates IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE
  matrix jsonb;
  corrected_matrix jsonb;
  tablet_target_ids text[];
  tablet_target_id text;
  task record;
  corrected_task jsonb;
  section_name text;
  selected jsonb;
  corrected_selection jsonb;
  changed_tasks integer := 0;
  changed_catalogs integer := 0;
  revision text;
BEGIN
  SELECT data INTO matrix FROM release_testing_settings WHERE key = 'compatibility-matrix';
  IF matrix IS NOT NULL THEN
    SELECT jsonb_agg(CASE
      WHEN item->>'id' = 'browser' THEN jsonb_set(item, '{category}', '"browser"'::jsonb)
      WHEN item->>'id' = 'android' THEN jsonb_set(item, '{targetPlatforms}', '["android"]'::jsonb)
      ELSE item END ORDER BY position)
    INTO corrected_matrix
    FROM jsonb_array_elements(matrix) WITH ORDINALITY AS entry(item, position);
    IF corrected_matrix IS DISTINCT FROM matrix AND corrected_matrix IS NOT NULL THEN
      UPDATE release_testing_settings SET data = corrected_matrix, updated_at = now() WHERE key = 'compatibility-matrix';
      changed_catalogs := 1;
    END IF;
  END IF;

  SELECT COALESCE(array_agg(target->>'id'), ARRAY[]::text[]) INTO tablet_target_ids
  FROM release_testing_settings, jsonb_array_elements(data) AS entry(target)
  WHERE key = 'targets' AND target->>'platform' = 'android-tablet';

  FOR task IN SELECT id, data FROM release_testing_candidates
    WHERE data->'testing' ?| tablet_target_ids OR data->'submissions' ?| tablet_target_ids
  LOOP
    corrected_task := task.data;
    FOREACH tablet_target_id IN ARRAY tablet_target_ids LOOP
      FOREACH section_name IN ARRAY ARRAY['testing', 'submissions'] LOOP
        selected := corrected_task #> ARRAY[section_name, tablet_target_id, 'compatibilityVersionIds'];
        IF jsonb_typeof(selected) IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
        IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(selected) AS entry(id)
          WHERE id ~ '^android-(10|11|12|13|14|15|16|17)$') THEN CONTINUE; END IF;

        -- Only rewrite known phone IDs on a confirmed tablet target.
        -- Preserve disabled choices, unknown IDs, and the first occurrence's order.
        IF matrix IS NOT NULL AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(selected) AS entry(id)
          WHERE id ~ '^android-(10|11|12|13|14|15|16|17)$'
            AND NOT EXISTS (
              SELECT 1 FROM jsonb_array_elements(matrix) AS catalog(system),
                jsonb_array_elements(system->'versions') AS choice(version)
              WHERE system->>'id' = 'android-tablet'
                AND version->>'id' = 'android-tablet-' || substring(id FROM 9)
            )
        ) THEN
          RAISE EXCEPTION 'Tablet compatibility catalog is missing a selected version; migration rolled back';
        END IF;

        SELECT jsonb_agg(id ORDER BY first_position) INTO corrected_selection FROM (
          SELECT CASE WHEN value ~ '^android-(10|11|12|13|14|15|16|17)$'
            THEN 'android-tablet-' || substring(value FROM 9) ELSE value END AS id,
            min(position) AS first_position
          FROM jsonb_array_elements_text(selected) WITH ORDINALITY AS entry(value, position)
          GROUP BY 1
        ) AS choices;
        corrected_task := jsonb_set(corrected_task, ARRAY[section_name, tablet_target_id, 'compatibilityVersionIds'], corrected_selection);
      END LOOP;
    END LOOP;
    IF corrected_task IS DISTINCT FROM task.data THEN
      revision := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
      UPDATE release_testing_candidates
      SET data = jsonb_set(corrected_task, '{updatedAt}', to_jsonb(revision)), updated_at = revision::timestamptz
      WHERE id = task.id;
      changed_tasks := changed_tasks + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'Compatibility migration: % catalog, % tasks updated', changed_catalogs, changed_tasks;
END $$;
COMMIT;
