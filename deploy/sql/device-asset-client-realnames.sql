BEGIN;

-- 设备资产接口白名单增加禅道中文名映射（account -> realname）；旧白名单账号原样保留。
ALTER TABLE device_asset_client_settings
  ADD COLUMN IF NOT EXISTS realnames jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(realnames) = 'object');

COMMIT;
