BEGIN;

-- 历史删除路径未清理序列号映射，先移除已经不存在的资产对应的孤儿记录，
-- 再建立外键级联，确保删除资产后同一序列号可以重新上报。
DELETE FROM device_asset_serials
WHERE asset_id NOT IN (SELECT id FROM phone_loan_assets);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'device_asset_serials_asset_id_fk'
  ) THEN
    ALTER TABLE device_asset_serials
      ADD CONSTRAINT device_asset_serials_asset_id_fk
      FOREIGN KEY (asset_id) REFERENCES phone_loan_assets(id) ON DELETE CASCADE;
  END IF;
END $$;

COMMIT;
