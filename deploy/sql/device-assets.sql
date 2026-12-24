BEGIN;

-- 设备序列号 -> 资产 id，仅用于客户端上报查重，不在台账展示。
CREATE TABLE IF NOT EXISTS device_asset_serials (
  serial text PRIMARY KEY,
  asset_id text NOT NULL REFERENCES phone_loan_assets(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
