-- unified-asset-fields-migration
BEGIN;

-- 统一资产资料字段：旧版“其他配件”的 name 折叠到 model（选填，空值不写入）。
-- 可重复执行：有 name 无 model 的记录迁移名称，其余只清理旧 name 字段。
UPDATE phone_loan_assets
SET record = CASE
  WHEN NULLIF(btrim(record->>'name'), '') IS NOT NULL
   AND NULLIF(btrim(record->>'model'), '') IS NULL
  THEN jsonb_set(record - 'name', '{model}', to_jsonb(btrim(record->>'name')))
  ELSE record - 'name'
END
WHERE record ? 'name';

COMMIT;
