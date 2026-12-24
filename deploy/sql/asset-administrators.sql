-- v1: provision the asset administrator group once. Keep the receipt even if
-- a super administrator subsequently removes members or deletes the group.
BEGIN;
SELECT pg_advisory_xact_lock(742619);
CREATE TABLE IF NOT EXISTS auth_group_seeds (
  seed_key text PRIMARY KEY,
  group_id text REFERENCES auth_groups(id) ON DELETE SET NULL,
  pending_personnel_ids text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  target_group text;
  directory jsonb;
  target_name text;
  target_id text;
  account record;
  pending text[] := '{}';
BEGIN
  IF EXISTS (SELECT FROM auth_group_seeds WHERE seed_key = 'asset-administrators-v1') THEN RETURN; END IF;

  SELECT id INTO target_group FROM auth_groups WHERE name = '资产管理员';
  IF target_group IS NULL THEN
    target_group := gen_random_uuid()::text;
    INSERT INTO auth_groups (id, name, description, created_at, updated_at)
      VALUES (target_group, '资产管理员', '登记资产归还，维护资产资料、接口白名单和通知模板', now(), now());
    INSERT INTO auth_group_permissions (group_id, permission)
      VALUES (target_group, 'assets:return'), (target_group, 'assets:manage');
  ELSIF ARRAY(SELECT permission FROM auth_group_permissions WHERE group_id = target_group ORDER BY permission)
      <> ARRAY['assets:manage', 'assets:return'] THEN
    -- Never add people to an unrelated group or elevate its existing members.
    RAISE WARNING '资产管理员同名分组权限不匹配，已跳过自动授权，请由超级管理员核对';
    RETURN;
  END IF;

  IF to_regclass('release_testing_settings') IS NOT NULL THEN
    SELECT COALESCE(data, '[]'::jsonb) INTO directory FROM release_testing_settings WHERE key = 'personnel' FOR SHARE;
  END IF;
  directory := COALESCE(directory, '[]'::jsonb);
  FOREACH target_name IN ARRAY ARRAY['肖强', '陈仕奇'] LOOP
    -- Resolve an unambiguous personnel binding, never a login or display name.
    SELECT min(p->>'userId') INTO target_id FROM jsonb_array_elements(directory) p
      WHERE btrim(p->>'name') = target_name
      HAVING count(*) = 1 AND bool_and(p->'enabled' = 'true'::jsonb);
    IF NULLIF(btrim(target_id), '') IS NULL OR
        (SELECT count(*) FROM jsonb_array_elements(directory) p WHERE p->>'userId' = target_id) <> 1 THEN
      RAISE WARNING '资产管理员未授权：% 的人员记录缺失、停用或不唯一', target_name;
      CONTINUE;
    END IF;

    SELECT id, active, roles INTO account FROM auth_users WHERE personnel_user_id = target_id;
    IF NOT FOUND THEN
      pending := array_append(pending, target_id);
      RAISE NOTICE '资产管理员待授权：% 尚未创建账号，已记录人员绑定', target_name;
    ELSIF account.active AND account.roles IN (ARRAY['member'], ARRAY['admin'], ARRAY['super_admin']) THEN
      INSERT INTO auth_group_members (group_id, user_id) VALUES (target_group, account.id) ON CONFLICT DO NOTHING;
      RAISE NOTICE '资产管理员已授权：%', target_name;
    ELSE
      RAISE WARNING '资产管理员未授权：% 的账号停用或角色不适用', target_name;
    END IF;
  END LOOP;
  INSERT INTO auth_group_seeds (seed_key, group_id, pending_personnel_ids)
    VALUES ('asset-administrators-v1', target_group, pending);
END $$;
COMMIT;
