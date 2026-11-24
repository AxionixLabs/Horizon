import { createHash } from "node:crypto";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { hasPermission } from "../../src/security/types.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SecurityService } from "../../src/security/service.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword, verifyPassword } from "../../src/security/password.js";
import type { AuthConfig } from "../../src/security/auth-config.js";

const config: AuthConfig = { sessionTtlMs: 3_600_000, cookieName: "relayhub_session", secureCookie: false };

describe("security roles and groups", () => {
  it("keeps lifecycle permissions restricted to administrator roles", async () => {
    const repository = new InMemorySecurityRepository();
    const user = newAuthUser({ username: "member", displayName: "普通成员", passwordHash: hashPassword("member-password"), roles: ["member"], active: true });
    await repository.saveUser(user);
    const service = new SecurityService(config, repository);
    const login = await service.login("member", "member-password");
    assert.equal(login.principal.permissions.includes("management:read"), true);
    assert.equal(login.principal.permissions.includes("task:create"), false);
    await service.createGroup("周报白名单", "", ["weekly-report:read", "task:create"]);
    const group = (await repository.listGroups())[0]!;
    await service.updateGroup(group.id, { memberIds: [user.id] });
    const principal = await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: login.cookie.split(";", 1)[0] } });
    assert(principal);
    assert.equal(principal.permissions.includes("weekly-report:read"), true);
    assert.equal(principal.permissions.includes("task:create"), false);
    assert.equal(service.authorize(principal, { access: "authenticated", requiredPermissions: ["task:create"] })?.status, 403);
  });

  it("gives administrators lifecycle permissions and supports logout", async () => {
    const repository = new InMemorySecurityRepository();
    const admin = newAuthUser({ username: "admin", displayName: "管理员", passwordHash: hashPassword("admin-password"), roles: ["admin"], active: true });
    await repository.saveUser(admin);
    const service = new SecurityService(config, repository);
    const login = await service.login("admin", "admin-password");
    assert.equal(service.authorize(login.principal, { access: "admin" }), undefined);
    assert.equal(login.principal.permissions.includes("task:progress:write"), true);
    const cookie = login.cookie.split(";", 1)[0]!;
    assert.match((await service.logout({ headers: { cookie } }))!, /Max-Age=0/);
    assert.equal(await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie } }), undefined);
  });
});

it("validates authentication settings without a disabled-mode escape hatch", () => {
  assert.deepEqual(loadAuthConfig({ AUTH_ENABLED: "false", ADMIN_API_TOKEN: "old-token" }), { sessionTtlMs: 43200000, cookieName: "relayhub_session", secureCookie: false });
  for (const env of [{ AUTH_SESSION_TTL_MS: "1" }, { AUTH_SESSION_TTL_MS: "99999999999999999" }, { AUTH_SESSION_TTL_MS: "NaN" }, { AUTH_COOKIE_NAME: "bad;cookie" }, { AUTH_BOOTSTRAP_USERNAME: "root" }, { AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "short" }]) assert.throws(() => loadAuthConfig(env));
  assert.equal(loadAuthConfig({ AUTH_SECURE_COOKIE: "true" }).secureCookie, true);
});

it("does not create additional bootstrap administrators and serializes last-super-admin changes", async () => {
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService({ ...config, bootstrapUsername: "root", bootstrapPassword: "root-password-123" }, repository);
  await Promise.all([service.initialize(), service.initialize()]);
  assert.equal((await service.listUsers()).length, 1);
  const changed = new SecurityService({ ...config, bootstrapUsername: "backdoor", bootstrapPassword: "another-password-123" }, repository);
  await changed.initialize();
  assert.equal((await service.listUsers()).length, 1);
  const other = await service.createUser({ username: "other", displayName: "二号", password: "other-password-123", roles: ["super_admin"] });
  const root = (await service.listUsers()).find(user => user.username === "root")!;
  const results = await Promise.allSettled([service.updateUserRoles(root.id, ["member"]), service.updateUserRoles(other.id, ["member"])]);
  assert.equal(results.filter(value => value.status === "rejected").length, 1);
  assert.equal((await service.listUsers()).filter(user => user.roles.includes("super_admin")).length, 1);
  await assert.rejects(service.updateUserRoles("missing", ["admin"]), /不存在/);
  await assert.rejects(service.createUser({ username: "root", displayName: "重复", password: "other-password-123", roles: ["member"] }), /已存在/);
  for (const patch of [{ username: "invalid space" }, { displayName: "" }, { password: "short" }, { roles: ["member", "super_admin"] }, { roles: [] }]) await assert.rejects(service.createUser({ username: "valid", displayName: "名字", password: "valid-password-123", roles: ["member"], ...patch }));
});

it("expires and revokes sessions, reflects disabled accounts, and bounds login attempts", async () => {
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService({ ...config, secureCookie: true }, repository);
  const user = await service.createUser({ username: "member", displayName: "成员", password: "  exact-password  ", roles: ["member"] });
  await assert.rejects(service.login("member", "exact-password"));
  const login = await service.login("member", "  exact-password  ");
  assert.match(login.cookie, /Secure$/);
  const cookie = login.cookie.split(";", 1)[0]!;
  const request = { method: "GET", url: new URL("http://localhost"), headers: { cookie } };
  const persisted = await repository.findUser(user.id); assert(persisted);
  await repository.saveUser({ ...persisted, active: false });
  assert.equal(await service.authenticate(request), undefined);
  await assert.rejects(service.login("member", "  exact-password  "));
  await repository.saveUser({ ...persisted, active: true });
  const token = cookie.split("=")[1]!;
  const session = await repository.findSession(createHash("sha256").update(token).digest("hex")); assert(session);
  await repository.saveSession({ ...session, expiresAt: new Date(0).toISOString() });
  assert.equal(await service.authenticate(request), undefined);
  assert.equal(await service.authenticate({ ...request, headers: { cookie: "relayhub_session=broken" } }), undefined);
  assert.equal(await service.authenticate({ ...request, headers: {} }), undefined);
  assert.match(await service.logout({ headers: {} }), /Max-Age=0/);
  for (let index = 0; index < 10; index++) await assert.rejects(service.login("nobody", "wrong-password", "1.1.1.1"), /用户名或密码/);
  await assert.rejects(service.login("nobody", "wrong-password", "1.1.1.1"), /次数过多/);
});

it("validates group data and rejects role-administration delegation", async () => {
  const service = new SecurityService(config);
  const group = await service.createGroup("周报", "说明", ["weekly-report:operate"]);
  assert.deepEqual(group.permissions, ["weekly-report:operate", "weekly-report:read"]);
  assert.equal((await service.updateGroup(group.id, { description: "" })).description, "");
  await assert.rejects(service.createGroup("周报", "", []), /已存在/);
  await service.createGroup("另一组", "", []);
  await assert.rejects(service.updateGroup(group.id, { name: "另一组" }), /已存在/);
  await assert.rejects(service.updateGroup(group.id, { memberIds: ["missing"] }), /成员不存在/);
  for (const permissions of [["identity:manage"], ["group:manage"], ["unknown"]]) await assert.rejects(service.updateGroup(group.id, { permissions }), /不可由分组/);
  await assert.rejects(service.updateGroup("missing", {}), /不存在/);
  await service.deleteGroup(group.id);
  await assert.rejects(service.deleteGroup(group.id), /不存在/);
  assert.equal(service.authorize(undefined, {}), undefined);
  assert.equal(service.authorize(undefined, { requiredPermissions: ["report:read"] })?.status, 401);
  assert.equal(verifyPassword("password", "invalid"), false);
  assert.equal(verifyPassword("password", "scrypt$short$short"), false);
  assert.equal(hasPermission({ kind: "user", id: "x", roles: ["member"], groups: [], permissions: ["identity:manage"] }, "identity:manage"), false);
});
