import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createSecurityModule } from "../../src/security/module.js";
import { SecurityService } from "../../src/security/service.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";

test("plant access is explicitly granted by groups and revoked on the same session without changing roles", async () => {
  const repository = new InMemorySecurityRepository();
  const security = new SecurityService({ sessionTtlMs: 3_600_000, cookieName: "test_session", secureCookie: false,
    bootstrapUsername: "root", bootstrapPassword: "test-password-123" }, repository);
  const app = createRelayApplication([createSecurityModule(security)]).setAuthenticator(security);
  await app.initialize();
  const member = newAuthUser({ username: "member", displayName: "成员", roles: ["member"], active: true, passwordHash: hashPassword("test-password-123") });
  const admin = newAuthUser({ ...member, username: "admin", displayName: "管理员", roles: ["admin"] });
  const outsider = newAuthUser({ ...member, username: "outsider", displayName: "未授权成员" });
  for (const user of [member, admin, outsider]) await repository.saveUser(user);
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/v1/auth`;
  const call = async (path: string, cookie = "", method = "GET", body?: unknown) => fetch(base + path, {
    method, headers: { cookie, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const permissions = async (cookie: string) => {
    const response = await call("/me", cookie); assert.equal(response.status, 200);
    const body = await response.json() as { permissions: string[] };
    return body.permissions.sort();
  };
  const access = async (cookie: string) => (await permissions(cookie)).includes("plants:read");
  try {
    const cookies: Record<string, string> = {};
    for (const username of ["root", "member", "admin", "outsider"]) {
      const login = await call("/login", "", "POST", { username, password: "test-password-123" });
      assert.equal(login.status, 200); cookies[username] = login.headers.get("set-cookie")!.split(";")[0]!;
      assert.equal(await access(cookies[username]!), username === "root");
    }
    const root = cookies.root!;
    const baseline = { member: await permissions(cookies.member!), admin: await permissions(cookies.admin!), outsider: await permissions(cookies.outsider!) };
    const catalog = await call("/groups", root);
    assert.deepEqual(((await catalog.json()) as { permissions: string[] }).permissions, ["plants:read", "plants:care", "plants:manage", "overtime:read", "task:reorder", "audit:read"]);
    const input = { name: "植间来信成员", permissions: ["plants:read"] };
    for (const cookie of [cookies.member!, cookies.admin!]) assert.equal((await call("/groups", cookie, "POST", input)).status, 403);
    const created = await call("/groups", root, "POST", input); assert.equal(created.status, 201);
    const group = await created.json() as { id: string };
    const path = `/groups/${group.id}`;
    assert.equal((await call(path, root, "PATCH", { memberIds: [member.id, admin.id] })).status, 200);
    for (const username of ["member", "admin"] as const) {
      assert.deepEqual(await permissions(cookies[username]!), [...baseline[username], "plants:read"].sort(), "only the selected extra permission is added");
    }
    assert.deepEqual(await permissions(cookies.outsider!), baseline.outsider);
    assert.equal(await access(cookies.outsider!), false);
    const persisted = await repository.findGroup(group.id);
    assert.deepEqual(persisted?.permissions, ["plants:read"]);

    const second = await security.createGroup("养护分组", "", ["plants:read"]);
    await security.updateGroup(second.id, { memberIds: [member.id] });
    assert.equal((await call(path, root, "PATCH", { memberIds: [] })).status, 200);
    assert.equal(await access(cookies.admin!), false);
    assert.deepEqual(await permissions(cookies.admin!), baseline.admin, "removing the group keeps all administrator permissions");
    assert.equal(await access(cookies.member!), true, "another group still grants access");
    assert.equal((await call(`/groups/${second.id}`, root, "PATCH", { permissions: [] })).status, 200);
    assert.equal(await access(cookies.member!), false);
    assert.deepEqual(await permissions(cookies.member!), baseline.member, "unchecking the permission keeps all member permissions");
    assert.equal((await call(path, root, "PATCH", { memberIds: [member.id] })).status, 200);
    assert.equal(await access(cookies.member!), true);
    assert.equal((await call(path, root, "DELETE")).status, 204);
    assert.equal(await access(cookies.member!), false);
    assert.equal(await access(root), true);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});
