import { createHash, randomUUID } from "node:crypto";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { GROUP_PERMISSION_KEYS, hasPermission, rolePermissions } from "../../src/security/types.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SecurityService } from "../../src/security/service.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword, verifyPassword } from "../../src/security/password.js";
import type { AuthConfig } from "../../src/security/auth-config.js";

const config: AuthConfig = { sessionTtlMs: 3_600_000, cookieName: "platform_session", secureCookie: false };

it("clears obsolete stored group grants on startup without changing members, roles or valid extra grants", async () => {
  const repository = new InMemorySecurityRepository();
  const user = newAuthUser({ username: "member", displayName: "成员", passwordHash: hashPassword("member-password"), roles: ["member"], active: true });
  await repository.saveUser(user);
  const timestamp = "2026-11-01T00:00:00.000Z";
  await repository.saveGroup({ id: "old", name: "植间来信", description: "养护成员", permissions: ["management:read", "task:create", "task:content:write", "report:generate", "plants:read"], memberIds: [user.id], createdAt: timestamp, updatedAt: timestamp });
  const service = new SecurityService(config, repository);
  await service.initialize();
  const saved = await repository.findGroup("old");
  assert.deepEqual(saved?.permissions, ["plants:read"]);
  assert.deepEqual(saved?.memberIds, [user.id]);
  assert.equal(saved?.name, "植间来信");
  assert.equal(saved?.description, "养护成员");
  assert.equal(saved?.createdAt, timestamp);
  assert.notEqual(saved?.updatedAt, timestamp);
  assert.deepEqual(await repository.findUser(user.id), user);
  await service.initialize();
  assert.deepEqual(await repository.findGroup("old"), saved, "another startup does not rewrite clean groups");
});

describe("security roles and groups", () => {
  it("keeps member and guest asset permissions equal, and limits additional grants to assets", async () => {
    const base = ["assets:borrow", "assets:export", "assets:read"];
    const full = [...base, "assets:manage", "assets:return"].sort();
    for (const role of ["member", "guest", "admin", "super_admin"]) {
      const grants = rolePermissions([role]).filter(permission => permission.startsWith("assets:")).sort();
      assert.deepEqual(grants, role === "member" || role === "guest" ? base : full, role);
    }
    const repository = new InMemorySecurityRepository();
    const service = new SecurityService(config, repository);
    const member = newAuthUser({ username: "member", displayName: "成员", passwordHash: hashPassword("member-password"), roles: ["member"], active: true });
    const guest = newAuthUser({ ...member, username: "guest", roles: ["guest"] });
    await repository.saveUser(member);
    await repository.saveUser(guest);
    const group = await service.createGroup("资产管理员", "", ["assets:return", "assets:manage"]);
    await service.updateGroup(group.id, { memberIds: [member.id, guest.id] });
    assert.deepEqual((await service.resolvePrincipal(guest.id))?.permissions, rolePermissions(["guest"]));
    const principal = await service.resolvePrincipal(member.id);
    assert.deepEqual(principal?.roles, ["member"]);
    assert.deepEqual(principal?.permissions, [...rolePermissions(["member"]), "assets:return", "assets:manage"]);
    await service.updateGroup(group.id, { memberIds: [] });
    await service.initialize();
    assert.deepEqual((await service.resolvePrincipal(member.id))?.permissions, rolePermissions(["member"]));
  });

  it("gives visitor accounts only asset permissions and confines protected routes", async () => {
    const repository = new InMemorySecurityRepository();
    const service = new SecurityService({ ...config, guestUsername: "guest", guestPassword: "guest-password-123" }, repository);
    await service.initialize();
    const login = await service.login("guest", "guest-password-123");
    assert.deepEqual(login.user.roles, ["guest"]);
    assert.deepEqual([...login.principal.permissions].sort(), ["assets:borrow", "assets:export", "assets:read"]);
    assert.equal(service.authorize(login.principal, { access: "authenticated", guestAllowed: true, requiredPermissions: ["assets:read"] }), undefined);
    assert.equal(service.authorize(login.principal, { access: "authenticated", requiredPermissions: ["management:read"] })?.status, 403);
    assert.equal(service.authorize(login.principal, { access: "authenticated" })?.status, 403);
    assert.equal(service.authorize(login.principal, { access: "authenticated", guestAllowed: true, requiredPermissions: ["assets:borrow"] }), undefined);
  });

  it("creates a restricted visitor session without requiring credentials", async () => {
    const repository = new InMemorySecurityRepository();
    const service = new SecurityService(config, repository);
    const login = await service.guestLogin();
    assert.deepEqual(login.user.roles, ["guest"]);
    assert.deepEqual([...login.principal.permissions].sort(), ["assets:borrow", "assets:export", "assets:read"]);
    const principal = await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: login.cookie.split(";", 1)[0] } });
    assert.equal(principal?.roles[0], "guest");
    assert.equal(hasPermission({ ...login.principal, permissions: ["assets:return"] }, "assets:return"), false);
    assert.deepEqual(await service.listUsers(), []);
    await assert.rejects(service.updateUserRoles(login.user.id, ["admin"]));
    const adminService = new SecurityService({ ...config, bootstrapUsername: "guest", bootstrapPassword: "root-password-123" }, repository);
    await adminService.initialize();
    const admin = await adminService.login("guest", "root-password-123");
    assert.deepEqual(admin.user.roles, ["super_admin"]);
    const visitor = await adminService.guestLogin();
    assert.equal(visitor.user.id, login.user.id);
    assert.notEqual(visitor.cookie, login.cookie);
    await assert.rejects(adminService.resetPassword(admin.user.id, visitor.user.id, { operationId: randomUUID(), expectedVersion: 0 }));
    const stored = await repository.findUser(visitor.user.id);
    assert(stored);
    await repository.saveUser({ ...stored, roles: ["admin"] });
    assert.equal(await adminService.resolvePrincipal(stored.id), undefined);
    await assert.rejects(adminService.guestLogin(), /访客入口暂不可用/);
  });

  it("reserves all settings permissions for super administrators, including persisted and injected grants", async () => {
    const repository = new InMemorySecurityRepository();
    const service = new SecurityService(config, repository);
    const settings = ["settings:read", "settings:write", "project:manage", "report:rules:write"] as const;
    const timestamp = new Date().toISOString();
    for (const role of ["member", "admin", "super_admin"] as const) {
      const user = newAuthUser({ username: role, displayName: role, passwordHash: hashPassword("settings-password"), roles: [role], active: true });
      await repository.saveUser(user);
      const login = await service.login(role, "settings-password");
      await repository.saveGroup({ id: role, name: role, description: "", permissions: [...settings, "audit:read"], memberIds: [user.id], createdAt: timestamp, updatedAt: timestamp });
      const principal = await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: login.cookie.split(";", 1)[0] } });
      assert(principal);
      for (const permission of settings) {
        assert.equal(login.principal.permissions.includes(permission), role === "super_admin");
        assert.equal(principal.permissions.includes(permission), role === "super_admin");
        assert.equal(hasPermission({ ...principal, permissions: [...settings] }, permission), role === "super_admin");
        assert.equal(service.authorize(principal, { access: "authenticated", requiredPermissions: [permission] })?.status, role === "super_admin" ? undefined : 403);
      }
      assert.equal(principal.permissions.includes("audit:read"), true);
      assert.equal(principal.permissions.includes("task:create"), role !== "member");
    }
    for (const permission of settings) {
      assert.equal(GROUP_PERMISSION_KEYS.includes(permission), false);
      await assert.rejects(service.createGroup(permission, "", [permission]), /不可由分组授予/);
      await assert.rejects(service.updateGroup("admin", { permissions: [permission] }), /不可由分组授予/);
    }
    assert((await service.listGroups()).every(group => group.permissions.length === 1 && group.permissions[0] === "audit:read"));
    await service.updateGroup("admin", { name: "普通管理员组" });
    assert.deepEqual((await repository.findGroup("admin"))?.permissions, ["audit:read"]);
  });

  it("keeps lifecycle permissions restricted to administrator roles", async () => {
    const repository = new InMemorySecurityRepository();
    const user = newAuthUser({ username: "member", displayName: "普通成员", passwordHash: hashPassword("member-password"), roles: ["member"], active: true });
    await repository.saveUser(user);
    const service = new SecurityService(config, repository);
    const login = await service.login("member", "member-password");
    assert.equal(login.principal.permissions.includes("management:read"), true);
    assert.equal(login.principal.permissions.includes("task:create"), false);
    await assert.rejects(service.createGroup("无效授权", "", ["task:create"]), /不可由分组/);
    await service.createGroup("审计白名单", "", ["audit:read"]);
    const group = (await repository.listGroups())[0]!;
    await service.updateGroup(group.id, { memberIds: [user.id] });
    const principal = await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: login.cookie.split(";", 1)[0] } });
    assert(principal);
    assert.equal(principal.permissions.includes("audit:read"), true);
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
    assert.equal(login.principal.permissions.includes("task:delete"), false);
    assert.equal(hasPermission({ ...login.principal, permissions: ["task:delete"] }, "task:delete"), false, "stale or injected grants cannot let an administrator delete tasks");
    const timestamp = new Date().toISOString();
    await repository.saveGroup({ id: "old-delete-grant", name: "old grant", description: "", permissions: ["task:delete"], memberIds: [admin.id], createdAt: timestamp, updatedAt: timestamp });
    const cookie = login.cookie.split(";", 1)[0]!;
    const refreshed = await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie } });
    assert.equal(refreshed?.permissions.includes("task:delete"), false, "persisted group grants must not restore task deletion");
    assert.match((await service.logout({ headers: { cookie } }))!, /Max-Age=0/);
    assert.equal(await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie } }), undefined);
  });
});

it("validates authentication settings without a disabled-mode escape hatch", () => {
  assert.deepEqual(loadAuthConfig({ AUTH_ENABLED: "false", ADMIN_API_TOKEN: "old-token" }), { sessionTtlMs: 43200000, cookieName: "platform_session", secureCookie: false });
  for (const env of [{ AUTH_SESSION_TTL_MS: "1" }, { AUTH_SESSION_TTL_MS: "99999999999999999" }, { AUTH_SESSION_TTL_MS: "NaN" }, { AUTH_COOKIE_NAME: "bad;cookie" }, { AUTH_BOOTSTRAP_USERNAME: "root" }, { AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "short" }]) assert.throws(() => loadAuthConfig(env));
  assert.equal(loadAuthConfig({ AUTH_SECURE_COOKIE: "true" }).secureCookie, true);
  assert.deepEqual(loadAuthConfig({ AUTH_GUEST_USERNAME: "guest", AUTH_GUEST_PASSWORD: "guest-password-123" }).guestUsername, "guest");
  for (const env of [{ AUTH_GUEST_USERNAME: "guest" }, { AUTH_GUEST_USERNAME: "guest", AUTH_GUEST_PASSWORD: "short" }]) assert.throws(() => loadAuthConfig(env));
});

it("does not create additional bootstrap administrators and serializes last-super-admin changes", async () => {
  const repository = new InMemorySecurityRepository();
  const personnel = ["other", "root", "valid"].map(id => ({ id, userId: `dd-${id}`, name: id, enabled: true }));
  const service = new SecurityService({ ...config, bootstrapUsername: "root", bootstrapPassword: "root-password-123" }, repository, async () => personnel);
  await Promise.all([service.initialize(), service.initialize()]);
  assert.equal((await service.listUsers()).length, 1);
  const changed = new SecurityService({ ...config, bootstrapUsername: "backdoor", bootstrapPassword: "another-password-123" }, repository);
  await changed.initialize();
  assert.equal((await service.listUsers()).length, 1);
  const other = await service.createUser({ personnelId: "other", roles: ["super_admin"] });
  const root = (await service.listUsers()).find(user => user.username === "root")!;
  const results = await Promise.allSettled([service.updateUserRoles(root.id, ["member"]), service.updateUserRoles(other.id, ["member"])]);
  assert.equal(results.filter(value => value.status === "rejected").length, 1);
  assert.equal((await service.listUsers()).filter(user => user.roles.includes("super_admin")).length, 1);
  await assert.rejects(service.updateUserRoles("missing", ["admin"]), /不存在/);
  const linkedRoot = await service.createUser({ personnelId: "root", roles: ["member"] });
  assert.equal(linkedRoot.username, "root·dd-root");
  await assert.rejects(service.createUser({ personnelId: "missing", roles: ["member"] }), /已有且已启用/);
  await assert.rejects(service.createUser({ personnelId: "valid", roles: ["member", "super_admin"] }));
  await assert.rejects(service.createUser({ personnelId: "valid", roles: [] }));
});

it("expires and revokes sessions, reflects disabled accounts, and bounds login attempts", async () => {
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService({ ...config, secureCookie: true }, repository);
  const user = newAuthUser({ username: "member", displayName: "成员", passwordHash: hashPassword("  exact-password  "), roles: ["member"], active: true });
  await repository.saveUser(user);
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
  assert.equal(await service.authenticate({ ...request, headers: { cookie: "platform_session=broken" } }), undefined);
  assert.equal(await service.authenticate({ ...request, headers: {} }), undefined);
  assert.match(await service.logout({ headers: {} }), /Max-Age=0/);
  for (let index = 0; index < 10; index++) await assert.rejects(service.login("nobody", "wrong-password", "1.1.1.1"), /用户名或密码/);
  await assert.rejects(service.login("nobody", "wrong-password", "1.1.1.1"), /次数过多/);
});

it("validates group data and rejects role-administration delegation", async () => {
  const service = new SecurityService(config);
  const group = await service.createGroup("植间来信", "说明", ["plants:read"]);
  assert.deepEqual(group.permissions, ["plants:read"]);
  assert.equal((await service.updateGroup(group.id, { description: "" })).description, "");
  await assert.rejects(service.createGroup("植间来信", "", []), /已存在/);
  await service.createGroup("另一组", "", []);
  await assert.rejects(service.updateGroup(group.id, { name: "另一组" }), /已存在/);
  await assert.rejects(service.updateGroup(group.id, { memberIds: ["missing"] }), /成员不存在/);
  for (const permissions of [["identity:manage"], ["group:manage"], ["task:delete"], ["report:generate"], ["task:content:write"], ["management:read"], ["unknown"]]) await assert.rejects(service.updateGroup(group.id, { permissions }), /不可由分组/);
  await assert.rejects(service.updateGroup("missing", {}), /不存在/);
  await service.deleteGroup(group.id);
  await assert.rejects(service.deleteGroup(group.id), /不存在/);
  assert.equal(service.authorize(undefined, {}), undefined);
  assert.equal(service.authorize(undefined, { requiredPermissions: ["report:read"] })?.status, 401);
  assert.equal(verifyPassword("password", "invalid"), false);
  assert.equal(verifyPassword("password", "scrypt$short$short"), false);
  assert.equal(hasPermission({ kind: "user", id: "x", roles: ["member"], groups: [], permissions: ["identity:manage"] }, "identity:manage"), false);
});

it("creates accounts only from enabled personnel, supports Chinese names and returns a unique generated password once", async () => {
  const personnel = [
    { id: "one", userId: "dd-one", name: "张三", enabled: true },
    { id: "two", userId: "dd-two", name: "张三", enabled: true },
    { id: "disabled", userId: "dd-disabled", name: "停用人员", enabled: false },
    { id: "unmatched", userId: "", name: "未匹配", enabled: true },
  ];
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService(config, repository, async () => personnel);
  for (const personnelId of ["missing", "disabled", "unmatched"]) await assert.rejects(service.createUser({ personnelId, roles: ["admin"] }), /已有且已启用/);
  const attempts = await Promise.allSettled([service.createUser({ personnelId: "one", roles: ["admin"] }), service.createUser({ personnelId: "one", roles: ["member"] })]);
  assert.equal(attempts.filter(value => value.status === "fulfilled").length, 1);
  const created = attempts.find(value => value.status === "fulfilled"); assert(created?.status === "fulfilled");
  const first = created.value;
  assert.equal(first.username, "张三"); assert.equal(first.personnelUserId, "dd-one");
  assert.equal(first.initialPassword.length, 24);
  assert.equal((await service.login(" 张三 ", first.initialPassword)).user.id, first.id);
  assert.equal("initialPassword" in (await service.listUsers())[0]!, false);
  const persisted = await repository.findUser(first.id); assert(persisted);
  assert.notEqual(persisted.passwordHash, first.initialPassword);
  assert.equal(verifyPassword(first.initialPassword, persisted.passwordHash), true);
  const second = await service.createUser({ personnelId: "two", roles: ["member"] });
  assert.notEqual(second.initialPassword, first.initialPassword);
  assert.equal(second.displayName, "张三"); assert.equal(second.username, "张三·dd-two"); assert.notEqual(second.id, first.id);
  personnel[0]!.id = "reimported";
  await assert.rejects(service.createUser({ personnelId: "reimported", roles: ["member"] }), /该人员已有账号/);
});

it("changes only the verified account password and invalidates its sessions including a racing old-password login", async () => {
  const repository = new InMemorySecurityRepository();
  const user = newAuthUser({ username: "张三", displayName: "张三", passwordHash: hashPassword("old-password-123"), roles: ["member"], active: true });
  const other = newAuthUser({ username: "李四", displayName: "李四", passwordHash: hashPassword("other-password-123"), roles: ["admin"], active: true });
  await repository.saveUser(user); await repository.saveUser(other);
  const service = new SecurityService(config, repository);
  const session = await service.login("张三", "old-password-123"), anotherDevice = await service.login("张三", "old-password-123"), otherSession = await service.login("李四", "other-password-123");
  const authenticate = (cookie: string) => service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: cookie.split(";")[0] } });
  await assert.rejects(service.changePassword(user.id, "incorrect", "new-password-123"), /当前密码不正确/);
  for (const password of ["short", " ".repeat(12), "a".repeat(513), "old-password-123"]) await assert.rejects(service.changePassword(user.id, "old-password-123", password));
  assert.equal((await authenticate(session.cookie))?.id, user.id);
  const [racingLogin, changed] = await Promise.all([service.login("张三", "old-password-123"), service.changePassword(user.id, "old-password-123", "new-password-123")]);
  assert.match(changed, /Max-Age=0/);
  for (const cookie of [session.cookie, anotherDevice.cookie, racingLogin.cookie]) assert.equal(await authenticate(cookie), undefined);
  assert.equal((await authenticate(otherSession.cookie))?.id, other.id);
  await assert.rejects(service.login("张三", "old-password-123"), /用户名或密码/);
  assert.equal((await service.login("张三", "new-password-123")).user.id, user.id);
  assert.equal((await repository.findUser(user.id))?.roles[0], "member");
  for (let index = 0; index < 10; index++) await assert.rejects(service.changePassword(user.id, "wrong", "another-password-123", "another-ip"), /当前密码不正确/);
  await assert.rejects(service.changePassword(user.id, "wrong", "another-password-123", "another-ip"), /次数过多/);
});


it("resets passwords atomically, preserves account state and keeps operation receipts without secrets", async () => {
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService(config, repository);
  const actor = newAuthUser({ username: "root", displayName: "超管", passwordHash: hashPassword("root-password-123"), roles: ["super_admin"], active: true });
  const user = newAuthUser({ username: "张三", displayName: "张三", passwordHash: hashPassword("old-password-123"), roles: ["member"], active: true });
  const admin = newAuthUser({ username: "admin", displayName: "管理员", passwordHash: hashPassword("admin-password-123"), roles: ["admin"], active: true });
  await repository.saveUser(actor); await repository.saveUser(user); await repository.saveUser(admin);
  const input = { operationId: randomUUID(), expectedVersion: 0 };
  for (const id of [user.id, admin.id, "missing"]) await assert.rejects(service.resetPassword(id, user.id, input), /仅超级管理员/);
  await assert.rejects(service.resetPassword(actor.id, actor.id, input), /修改密码/);
  await assert.rejects(service.resetPassword(actor.id, "missing", input), /不存在/);
  for (const value of [{ ...input, expectedVersion: -1 }, { ...input, expectedVersion: 0.5 }, { ...input, operationId: "short" }]) await assert.rejects(service.resetPassword(actor.id, user.id, value), /请求无效/);
  const device = await service.login(user.username, "old-password-123");
  const reset = await service.resetPassword(actor.id, user.id, input);
  assert.equal(reset.account.passwordChangeRequired, true); assert.equal(reset.account.passwordVersion, 1);
  assert.equal(reset.account.active, true); assert.deepEqual(reset.account.roles, ["member"]);
  assert.equal(await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: device.cookie.split(";")[0] } }), undefined);
  await assert.rejects(service.login(user.username, "old-password-123"));
  const login = await service.login(user.username, reset.temporaryPassword);
  assert.equal(login.user.passwordChangeRequired, true); assert.deepEqual(login.principal.permissions, []);
  assert.equal(service.authorize(login.principal, { access: "authenticated" })?.status, 403);
  assert.equal(service.authorize(login.principal, { access: "authenticated", allowPasswordChangeRequired: true }), undefined);
  const restarted = new SecurityService(config, repository);
  const receipt = await restarted.passwordResetStatus(actor.id, user.id, input.operationId);
  assert.equal(receipt.applied, true); assert.equal("temporaryPassword" in receipt, false);
  assert.equal(JSON.stringify(await repository.findPasswordReset(input.operationId)).includes(reset.temporaryPassword), false);
  await assert.rejects(restarted.resetPassword(actor.id, user.id, input), /已处理/);
  await assert.rejects(restarted.resetPassword(actor.id, user.id, { ...input, operationId: randomUUID() }), /已发生变化/);
  await assert.rejects(restarted.passwordResetStatus(actor.id, admin.id, input.operationId), /无法读取/);
  await assert.rejects(restarted.passwordResetStatus(actor.id, "missing", input.operationId), /不存在/);
  await service.changePassword(user.id, reset.temporaryPassword, "my-own-password-123");
  assert.equal((await service.login(user.username, "my-own-password-123")).user.passwordChangeRequired, false);
  const disabled = { ...(await repository.findUser(user.id))!, active: false };
  await repository.saveUser(disabled);
  const again = await service.resetPassword(actor.id, user.id, { operationId: randomUUID(), expectedVersion: 2 });
  assert.equal(again.account.active, false);
  await assert.rejects(service.login(user.username, again.temporaryPassword));
});

it("allows only one concurrent reset and rolls back the password, revocations and receipt together", async () => {
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService(config, repository);
  const actor = newAuthUser({ username: "root", displayName: "超管", passwordHash: hashPassword("root-password-123"), roles: ["super_admin"], active: true });
  const target = newAuthUser({ username: "other-root", displayName: "另一超管", passwordHash: hashPassword("old-password-123"), roles: ["super_admin"], active: true });
  await repository.saveUser(actor); await repository.saveUser(target);
  const oldLogin = await service.login(target.username, "old-password-123");
  const original = repository.savePasswordReset.bind(repository);
  repository.savePasswordReset = async () => { throw new Error("storage failed"); };
  const operationId = randomUUID();
  await assert.rejects(service.resetPassword(actor.id, target.id, { operationId, expectedVersion: 0 }), /storage failed/);
  assert.equal((await repository.findUser(target.id))?.passwordVersion, 0);
  assert.equal(await repository.findPasswordReset(operationId), undefined);
  assert.equal((await service.authenticate({ method: "GET", url: new URL("http://localhost"), headers: { cookie: oldLogin.cookie.split(";")[0] } }))?.id, target.id);
  assert.equal((await service.passwordResetStatus(actor.id, target.id, operationId)).applied, false);
  repository.savePasswordReset = original;
  const attempts = await Promise.allSettled([service.resetPassword(actor.id, target.id, { operationId, expectedVersion: 0 }), service.resetPassword(actor.id, target.id, { operationId: randomUUID(), expectedVersion: 0 })]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  assert.equal((await repository.findUser(target.id))?.passwordVersion, 1);
  await assert.rejects(service.resetPassword(target.id, actor.id, { operationId: randomUUID(), expectedVersion: 0 }), /仅超级管理员/);
  await repository.saveUser({ ...actor, active: false });
  await assert.rejects(service.resetPassword(actor.id, target.id, { operationId: randomUUID(), expectedVersion: 1 }), /仅超级管理员/);
});
