BEGIN;

-- 管理端常用筛选字段保存在 JSONB 中，补充表达式索引，避免资产量增长后全表扫描。
CREATE INDEX IF NOT EXISTS phone_loan_assets_category_idx
  ON phone_loan_assets ((record->>'category'));

CREATE INDEX IF NOT EXISTS phone_loan_assets_created_at_idx
  ON phone_loan_assets ((record->>'createdAt'));

CREATE INDEX IF NOT EXISTS phone_loan_assets_current_loan_user_idx
  ON phone_loan_assets ((record->'currentLoan'->>'userId'))
  WHERE record->'currentLoan' IS NOT NULL;

CREATE INDEX IF NOT EXISTS phone_loan_assets_current_loan_type_idx
  ON phone_loan_assets ((record->'currentLoan'->>'borrowType'))
  WHERE record->'currentLoan' IS NOT NULL;

CREATE INDEX IF NOT EXISTS phone_loan_assets_current_loan_due_idx
  ON phone_loan_assets ((record->'currentLoan'->>'dueDate'))
  WHERE record->'currentLoan' IS NOT NULL;

COMMIT;
