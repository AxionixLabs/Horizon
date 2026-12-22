BEGIN;

-- 设备资产接口的客户端账号白名单；由资产管理页面维护，每次设备接口请求读取最新值。
CREATE TABLE IF NOT EXISTS device_asset_client_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL CHECK (revision > 0),
  accounts text[] NOT NULL DEFAULT ARRAY[]::text[],
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
