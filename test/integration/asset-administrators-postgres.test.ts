import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it, type TestContext } from "node:test";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { newAuthUser, PostgresSecurityRepository } from "../../src/security/repository.js";
import { SecurityService } from "../../src/security/service.js";
import { rolePermissions } from "../../src/security/types.js";
import { PostgresDatabase } from "../../src/storage/database.js";

const databaseUrl = process.env.TEST_POSTGRES_URL;
const xiao = { id: "p1", name: "肖强", userId: "dd-xiao", enabled: true };
const chen = { id: "p2", name: "陈仕奇", userId: "dd-chen", enabled: true };

async function setup(t: TestContext, personnel: typeof xiao[]) {
  const control = new PostgresDatabase(databaseUrl!);
  const schema = "asset_admin_" + randomUUID().replaceAll("-", "");
  const url = new URL(databaseUrl!);
  url.searchParams.set("options", "-c search_path=" + schema);
  const database = new PostgresDatabase(url.toString());
  t.after(async () => {
    await database.close();
    await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await control.close();
  });
  await control.query(`CREATE SCHEMA ${schema}`);
  await database.query(await readFile("deploy/sql/auth.sql", "utf8"));
  const sql = await readFile("deploy/sql/asset-administrators.sql", "utf8");
  await database.query("CREATE TABLE release_testing_settings (key text PRIMARY KEY, data jsonb)");
  await database.query("INSERT INTO release_testing_settings VALUES ('personnel', $1)", [JSON.stringify(personnel)]);
  const repository = new PostgresSecurityRepository(database);
  const service = new SecurityService(loadAuthConfig({}), repository, async () => personnel);
  const existing = async (username: string, personnelUserId?: string, guest = false) => {
    const account = newAuthUser({ username, displayName: username, personnelUserId, active: true,
      passwordHash: "unused", roles: [guest ? "guest" : "member"] });
    await repository.saveUser(account);
    return account;
  };
  return { service, existing, migrate: () => database.query(sql) };
}

it("provisions only linked accounts and respects later revocation, group deletion and redeployment", { skip: !databaseUrl }, async t => {
  const { service, existing, migrate } = await setup(t, [xiao, chen]);
  const a = await existing("account-a", xiao.userId), b = await existing("account-b", chen.userId);
  const namesake = await existing(xiao.name);
  await migrate();
  await service.initialize();
  const [group] = await service.listGroups();
  assert.equal(group?.name, "资产管理员");
  assert.deepEqual(group.memberIds.sort(), [a.id, b.id].sort());
  for (const user of [a, b, namesake]) {
    const principal = await service.resolvePrincipal(user.id);
    assert.deepEqual(principal?.roles, ["member"]);
    const extra = user === namesake ? [] : ["assets:manage", "assets:return"];
    assert.deepEqual(principal?.permissions.slice().sort(), [...rolePermissions(["member"]), ...extra].sort());
  }
  await service.updateGroup(group.id, { memberIds: [b.id] });
  await migrate();
  await service.initialize();
  assert.deepEqual((await service.resolvePrincipal(a.id))?.permissions, rolePermissions(["member"]));
  await service.deleteGroup(group.id);
  await migrate();
  assert.deepEqual(await service.listGroups(), []);
});

it("pins pending grants to unique personnel IDs and preserves existing asset group members", { skip: !databaseUrl }, async t => {
  const { service, existing, migrate } = await setup(t, [xiao, chen]);
  const previous = await existing("previous");
  const group = await service.createGroup("资产管理员", "保留", ["assets:return", "assets:manage"]);
  await service.updateGroup(group.id, { memberIds: [previous.id] });
  await migrate();
  const a = await service.createUser({ personnelId: xiao.id, roles: ["member"] });
  const b = await service.createUser({ personnelId: chen.id, roles: ["member"] });
  assert.deepEqual((await service.listGroups())[0]?.memberIds.sort(), [previous.id, a.id, b.id].sort());
  await service.updateGroup(group.id, { memberIds: [] });
  await migrate();
  assert.deepEqual((await service.listGroups())[0]?.memberIds, []);
});

it("keeps pre-migration account creation working and skips disabled or ambiguous personnel", { skip: !databaseUrl }, async t => {
  const { service, existing, migrate } = await setup(t, [xiao, { ...xiao, id: "other", userId: "other" }, { ...chen, enabled: false }]);
  await service.createUser({ personnelId: xiao.id, roles: ["member"] });
  await existing("b", chen.userId);
  await migrate();
  assert.deepEqual((await service.listGroups())[0]?.memberIds, []);
});

it("skips ambiguous personnel, guest accounts and unrelated groups with the same name", { skip: !databaseUrl }, async t => {
  const { service, existing, migrate } = await setup(t, [xiao, { ...xiao, id: "other", userId: "other" }, chen]);
  await existing("a", xiao.userId);
  await existing("b", chen.userId, true);
  const unrelated = await service.createGroup("资产管理员", "", ["audit:read"]);
  await migrate();
  assert.deepEqual(await service.listGroups(), [unrelated]);
  await service.deleteGroup(unrelated.id);
  await migrate();
  assert.deepEqual((await service.listGroups())[0]?.memberIds, []);
});

it("never transfers pending access to a guest or a group repurposed by an administrator", { skip: !databaseUrl }, async t => {
  const { service, migrate } = await setup(t, [xiao, chen]);
  await migrate();
  const [group] = await service.listGroups();
  assert(group);
  await service.createUser({ personnelId: xiao.id, roles: ["guest"] });
  await service.updateGroup(group.id, { permissions: ["assets:manage", "assets:return", "audit:read"] });
  await service.createUser({ personnelId: chen.id, roles: ["member"] });
  assert.deepEqual((await service.listGroups())[0]?.memberIds, []);
});

it("leaves a new directory empty and does not grant roles to names added later", { skip: !databaseUrl }, async t => {
  const people: typeof xiao[] = [];
  const { service, migrate } = await setup(t, people);
  await migrate();
  people.push(xiao);
  const user = await service.createUser({ personnelId: xiao.id, roles: ["member"] });
  assert.deepEqual((await service.resolvePrincipal(user.id))?.permissions, rolePermissions(["member"]));
});
