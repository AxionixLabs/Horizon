import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { exactPath } from "../../src/core/http-routes.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import type { AuthConfig } from "../../src/security/auth-config.js";

const auth: AuthConfig = { sessionTtlMs: 3_600_000, cookieName: "relayhub_session", secureCookie: false };
const config = { releaseId: "auth-test", access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" as const } };

function call(url: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: any }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { method: options.method, headers: { ...options.headers, ...(options.body === undefined ? {} : { "content-length": String(Buffer.byteLength(options.body)) }) } }, response => {
      const chunks: Buffer[] = []; response.on("data", chunk => chunks.push(Buffer.from(chunk))); response.on("end", () => { const body = Buffer.concat(chunks).toString("utf8"); resolve({ status: response.statusCode ?? 0, headers: response.headers, body: body ? JSON.parse(body) : undefined }); });
    }); request.on("error", reject); if (options.body) request.write(options.body); request.end();
  });
}

describe("HTTP authentication", () => {
  it("requires a session and applies group permissions", async () => {
    const repository = new InMemorySecurityRepository();
    const member = newAuthUser({ username: "member", displayName: "成员", passwordHash: hashPassword("member-password"), roles: ["member"], active: true });
    await repository.saveUser(member);
    const service = new SecurityService(auth, repository);
    const app = createRelayApplication([createSecurityModule(service)]).setAuthenticator(service);
    app.http.register({ id: "auth-test.weekly", method: "GET", access: "authenticated", requiredPermissions: ["weekly-report:read"], match: exactPath("/auth-test/weekly"), handle: () => ({ status: 200, body: { ok: true } }) });
    const server = createRelayHttpServer(config, app); server.listen(0, "127.0.0.1"); await once(server, "listening"); const address = server.address(); assert(address && typeof address === "object"); const url = `http://127.0.0.1:${address.port}`;
    try {
      assert.equal((await call(`${url}/auth-test/weekly`)).status, 401);
      const login = await call(`${url}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "member", password: "member-password" }) });
      assert.equal(login.status, 200); const cookie = String(login.headers["set-cookie"]?.[0] ?? "").split(";", 1)[0]; assert(cookie);
      assert.equal((await call(`${url}/auth-test/weekly`, { headers: { cookie } })).status, 403);
      const me = await call(`${url}/api/v1/auth/me`, { headers: { cookie } }); assert.equal(me.status, 200); assert.equal(me.body.user.username, "member");
      const groups = await call(`${url}/api/v1/auth/groups`, { headers: { cookie } }); assert.equal(groups.status, 403);
    } finally { server.close(); await once(server, "close"); await app.dispose(); }
  });
});

it("fails closed without authentication wiring and never accepts the removed administrator token", async () => {
  const app = createRelayApplication();
  app.http.register({ id: "protected", method: "POST", access: "admin", match: exactPath("/protected"), handle: () => { throw new Error("must not run"); } });
  const server = createRelayHttpServer(config, app).listen(0, "127.0.0.1");
  await once(server, "listening"); const address = server.address(); assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    assert.equal((await call(base + "/protected", { method: "POST", headers: { authorization: "Bearer old-admin-token" }, body: "invalid" })).status, 503);
    assert.equal((await call(base + "/api/v1/auth/me")).status, 404);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});

it("enforces the role matrix on real management routes and revokes group access on the same session", async () => {
  const security = new SecurityService({ ...auth, bootstrapUsername: "root", bootstrapPassword: "root-password-123" });
  const repository = new InMemoryReleaseTestingRepository();
  const tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "权限项目", owner: "测试" });
  const task = await tasks.createCandidate({ projectId: project.id, title: "受保护任务", owner: "主责", linkedTargets: [] });
  await repository.saveAttachment({ id: "attachment", candidateId: task.id, fileName: "proof.txt", mediaType: "text/plain", size: 4, data: Buffer.from("test"), createdAt: new Date().toISOString() });
  const app = createRelayApplication([createSecurityModule(security), createReleaseTestingModule(repository)]).setAuthenticator(security);
  app.http.register({ id: "weekly-fixture", access: "authenticated", requiredPermissions: ["weekly-report:read"], method: "GET", match: exactPath("/weekly-fixture"), handle: () => ({ status: 200, body: { ok: true } }) });
  await app.initialize();
  const server = createRelayHttpServer(config, app).listen(0, "127.0.0.1");
  await once(server, "listening"); const address = server.address(); assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const login = async (username: string, password: string) => {
    const response = await call(base + "/api/v1/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
    assert.equal(response.status, 200);
    assert.match(String(response.headers["set-cookie"]), /HttpOnly; SameSite=Strict/);
    return String(response.headers["set-cookie"]?.[0]).split(";", 1)[0]!;
  };
  try {
    const root = await login("root", "root-password-123");
    const userIds: Record<string, string> = {};
    for (const role of ["admin", "member"]) {
      const created = await call(base + "/api/v1/auth/users", { method: "POST", headers: { cookie: root }, body: JSON.stringify({ username: role, displayName: role, password: "test-password-123", roles: [role] }) });
      assert.equal(created.status, 201); userIds[role] = created.body.id;
      assert.equal(created.body.passwordHash, undefined);
    }
    const member = await login("member", "test-password-123"), admin = await login("admin", "test-password-123");
    const checks = [
      ["POST", "/api/v1/management/tasks"], ["DELETE", "/api/v1/management/tasks/task-1"],
      ["POST", "/api/v1/management/tasks/task-1/advance"], ["PATCH", "/api/v1/management/tasks/task-1"],
      ["GET", "/api/v1/management/personnel"], ["PATCH", "/api/v1/management/targets"],
      ["GET", "/api/v1/auth/groups"], ["POST", "/api/v1/auth/users"],
    ] as const;
    for (const [method, path] of checks) {
      assert.equal((await call(base + path, { method, body: method === "GET" ? undefined : "not-json" })).status, 401, path);
      assert.equal((await call(base + path, { method, headers: { cookie: member }, body: method === "GET" ? undefined : "not-json" })).status, 403, path);
    }
    assert.equal((await call(base + "/api/v1/management/board", { headers: { cookie: member } })).status, 200);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: admin } })).status, 200);
    assert.equal((await call(base + "/api/v1/auth/groups", { headers: { cookie: admin } })).status, 403);
    assert.equal((await call(base + "/weekly-fixture", { headers: { cookie: admin } })).status, 403);
    const created = await call(base + "/api/v1/auth/groups", { method: "POST", headers: { cookie: root }, body: JSON.stringify({ name: "白名单", permissions: ["weekly-report:read", "task:create", "settings:read", "task:content:write"] }) });
    assert.equal(created.status, 201);
    const groupPath = base + "/api/v1/auth/groups/" + created.body.id;
    assert.equal((await call(groupPath, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ memberIds: Object.values(userIds) }) })).status, 200);
    assert.equal((await call(base + "/weekly-fixture", { headers: { cookie: member } })).status, 200);
    assert.equal((await call(base + "/weekly-fixture", { headers: { cookie: admin } })).status, 200);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: member } })).status, 403);
    assert.equal((await call(base + "/api/v1/management/tasks", { method: "POST", headers: { cookie: member }, body: "invalid" })).status, 403);
    for (const patch of [{ progress: "test-running" }, { progressStatus: "completed" }, { blockers: [] }, { owner: "人" }, { testSupports: [] }, { developers: [] }]) {
      assert.equal((await call(base + "/api/v1/management/tasks/missing", { method: "PATCH", headers: { cookie: member }, body: JSON.stringify(patch) })).status, 403);
    }
    assert.equal((await call(groupPath, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ permissions: ["identity:manage"] }) })).status, 400);
    assert.equal((await call(groupPath, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ permissions: [123] }) })).status, 400);
    assert.equal((await call(base + "/api/v1/auth/users", { method: "POST", headers: { cookie: root, origin: "https://evil.example", "sec-fetch-site": "cross-site" }, body: "invalid" })).status, 403);
    assert.equal((await call(base + "/api/v1/auth/login", { method: "POST", headers: { origin: "null" }, body: "invalid" })).status, 403);
    assert.equal((await call(groupPath, { method: "DELETE", headers: { cookie: root } })).status, 204);
    assert.equal((await call(base + "/weekly-fixture", { headers: { cookie: member } })).status, 403);
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: member } })).status, 403);
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: admin } })).status, 200);
    assert.equal(await repository.findCandidate(task.id), undefined);
    assert.equal(await repository.readAttachment("attachment"), undefined);
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: admin } })).status, 404);
    const rootId = (await call(base + "/api/v1/auth/me", { headers: { cookie: root } })).body.user.id;
    assert.equal((await call(base + `/api/v1/auth/users/${rootId}/roles`, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ roles: ["member"] }) })).status, 400);
    assert.equal((await call(base + `/api/v1/auth/users/${userIds.admin}/roles`, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ roles: ["member"] }) })).status, 200);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: admin } })).status, 403);
    assert.equal((await call(base + "/api/v1/auth/logout", { method: "POST", headers: { cookie: member } })).status, 204);
    assert.equal((await call(base + "/api/v1/management/board", { headers: { cookie: member } })).status, 401);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});
