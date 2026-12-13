-- 萤火之森独立持久化迁移：新增表，不回填、不授权，允许重复执行。
BEGIN;
CREATE TABLE IF NOT EXISTS plants (
  id uuid PRIMARY KEY,
  grove_id text NOT NULL CHECK (grove_id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  site_id text NOT NULL CHECK (site_id IN ('fern-bank','morning-bank','light-bank','moss-bank','near-left','near-right')),
  archived_at timestamptz,
  data jsonb NOT NULL,
  CONSTRAINT plants_identity CHECK ((data->>'id' = id::text AND data->'location'->>'groveId' = grove_id AND data->'location'->>'siteId' = site_id) IS TRUE),
  CONSTRAINT plants_revision CHECK (((data->>'revision')::bigint BETWEEN 1 AND 9007199254740991) IS TRUE),
  CONSTRAINT plants_archive CHECK ((data ? 'archivedAt') AND ((data->>'archivedAt')::timestamptz IS NOT DISTINCT FROM archived_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS plants_active_site ON plants(grove_id, site_id) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS plant_care_records (
  plant_id uuid NOT NULL REFERENCES plants(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  care_date date NOT NULL CHECK (care_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  data jsonb NOT NULL,
  PRIMARY KEY (plant_id, id),
  CONSTRAINT plant_care_identity CHECK ((data->>'plantId' = plant_id::text AND data->>'id' = id::text AND (data->>'date')::date = care_date) IS TRUE),
  CONSTRAINT plant_care_kind CHECK ((data->>'kind' IN ('water','fertilize','prune','repot','observe')) IS TRUE)
);
CREATE INDEX IF NOT EXISTS plant_care_history ON plant_care_records(plant_id, care_date DESC, id);
COMMIT;
