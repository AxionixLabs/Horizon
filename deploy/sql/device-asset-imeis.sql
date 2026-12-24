BEGIN;

-- 一台设备可能有多个 IMEI（双卡机等），拆分后每个号码一行，用于唯一查重和精确查询。
CREATE TABLE IF NOT EXISTS device_asset_imeis (
  imei text PRIMARY KEY,
  asset_id text NOT NULL REFERENCES phone_loan_assets(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS device_asset_imeis_asset_id_idx
  ON device_asset_imeis (asset_id);

-- 同一号码被多条历史记录使用时，首次回填按创建时间、主键选定一条，重跑保留已有归属。
INSERT INTO device_asset_imeis (imei, asset_id)
SELECT DISTINCT ON (token) token, a.id
FROM phone_loan_assets AS a
CROSS JOIN LATERAL regexp_split_to_table(COALESCE(a.record->>'imei', ''), '[^0-9]+') AS token
WHERE token ~ '^[0-9]{14,16}$'
ORDER BY token, a.record->>'createdAt', a.id
ON CONFLICT (imei) DO NOTHING;

COMMIT;
