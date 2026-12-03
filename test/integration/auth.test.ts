import { randomUUID } from "node:crypto";
import { seedReleaseTargets } from "../helpers/release-testing-fixture.js";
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

const auth: AuthConfig = { sessionTtlMs: 3_600_000, cookieName: "platform_session", secureCookie: false };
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
    app.http.register({ id: "auth-test.audit", method: "GET", access: "authenticated", requiredPermissions: ["audit:read"], match: exactPath("/auth-test/audit"), handle: () => ({ status: 200, body: { ok: true } }) });
    const server = createRelayHttpServer(config, app); server.listen(0, "127.0.0.1"); await once(server, "listening"); const address = server.address(); assert(address && typeof address === "object"); const url = `http://127.0.0.1:${address.port}`;
    try {
      assert.equal((await call(`${url}/auth-test/audit`)).status, 401);
      const login = await call(`${url}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "member", password: "member-password" }) });
      assert.equal(login.status, 200); const cookie = String(login.headers["set-cookie"]?.[0] ?? "").split(";", 1)[0]; assert(cookie);
      assert.equal((await call(`${url}/auth-test/audit`, { headers: { cookie } })).status, 403);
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

it("creates a Chinese-name account from personnel and lets members change only their own password", async () => {
  const service = new SecurityService({ ...auth, bootstrapUsername: "root", bootstrapPassword: "root-password-123" }, undefined,
    async () => [
      { id: "person-1", userId: "dd-one", name: "张三", enabled: true },
      { id: "person-2", userId: "dd-two", name: "张三", department: "研发部", jobNumber: "A-02", enabled: true },
    ]);
  const app = createRelayApplication([createSecurityModule(service)]).setAuthenticator(service);
  await app.initialize();
  const server = createRelayHttpServer(config, app).listen(0, "127.0.0.1");
  await once(server, "listening"); const address = server.address(); assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const post = (path: string, body: unknown, cookie?: string) => call(base + path, { method: "POST", headers: cookie ? { cookie } : {}, body: JSON.stringify(body) });
  const cookie = (response: Awaited<ReturnType<typeof call>>) => String(response.headers["set-cookie"]?.[0]).split(";")[0]!;
  try {
    const rootLogin = await post("/api/v1/auth/login", { username: "root", password: "root-password-123" });
    const root = cookie(rootLogin);
    const input = { personnelId: "person-1", roles: ["member"] };
    assert.equal((await post("/api/v1/auth/users", input)).status, 401);
    assert.equal((await post("/api/v1/auth/users", { ...input, username: "自定义账号" }, root)).status, 400);
    assert.equal((await post("/api/v1/auth/users", { ...input, password: "manual-password-123" }, root)).status, 400);
    const created = await post("/api/v1/auth/users", input, root);
    assert.equal(created.status, 201); assert.equal(created.body.username, "张三"); assert.equal(created.body.displayName, "张三");
    assert.equal(created.body.personnelUserId, "dd-one"); assert.equal(created.body.passwordHash, undefined);
    const duplicateName = await post("/api/v1/auth/users", { personnelId: "person-2", roles: ["member"] }, root);
    assert.equal(duplicateName.status, 201); assert.equal(duplicateName.body.username, "张三·A-02");
    assert.equal(created.headers["cache-control"], "no-store");
    const initialPassword = created.body.initialPassword;
    const member = cookie(await post("/api/v1/auth/login", { username: "张三", password: initialPassword }));
    const secondDevice = cookie(await post("/api/v1/auth/login", { username: "张三", password: initialPassword }));
    assert.equal((await post("/api/v1/auth/users", input, member)).status, 403);
    const passwords = { currentPassword: initialPassword, newPassword: "new-password-123", userId: rootLogin.body.user.id };
    assert.equal((await post("/api/v1/auth/password", passwords)).status, 401);
    assert.equal((await post("/api/v1/auth/password", { ...passwords, currentPassword: "wrong" }, member)).status, 400);
    const crossSite = await call(base + "/api/v1/auth/password", { method: "POST", headers: { cookie: member, origin: "https://untrusted.example" }, body: JSON.stringify(passwords) });
    assert.equal(crossSite.status, 403);
    const changed = await post("/api/v1/auth/password", passwords, member);
    assert.equal(changed.status, 204); assert.match(String(changed.headers["set-cookie"]), /Max-Age=0/);
    for (const session of [member, secondDevice]) assert.equal((await call(base + "/api/v1/auth/me", { headers: { cookie: session } })).body.user, null);
    assert.equal((await post("/api/v1/auth/login", { username: "张三", password: initialPassword })).status, 401);
    assert.equal((await post("/api/v1/auth/login", { username: "张三", password: "new-password-123" })).status, 200);
    assert.equal((await post("/api/v1/auth/login", { username: "root", password: "root-password-123" })).status, 200);
    const users = await call(base + "/api/v1/auth/users", { headers: { cookie: root } });
    assert(users.body.every((user: Record<string, unknown>) => !("initialPassword" in user) && !("passwordHash" in user)));
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});

it("enforces the role matrix on real management routes and revokes group access on the same session", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  const now = new Date().toISOString();
  await repository.savePersonnel(["admin", "member"].map(id => ({ id, userId: `dd-${id}`, name: id, enabled: true, createdAt: now, updatedAt: now })));
  const security = new SecurityService({ ...auth, bootstrapUsername: "root", bootstrapPassword: "root-password-123" }, undefined, () => repository.listPersonnel());
  const tasks = new ReleaseTestingService(repository);
  await seedReleaseTargets(repository);
  const project = await tasks.createProject({ name: "权限项目", owner: "测试", targets: ["app-neewer-home-ios"] });
  const task = await tasks.createCandidate({ projectId: project.id, title: "受保护任务", owner: "主责", assignees: { ownerId: "member", supportIds: [], relatedIds: [] }, linkedTargets: ["app-neewer-home-ios"] });
  await repository.saveAttachment({ id: "attachment", candidateId: task.id, fileName: "proof.txt", mediaType: "text/plain", size: 4, data: Buffer.from("test"), createdAt: new Date().toISOString() });
  const app = createRelayApplication([createSecurityModule(security), createReleaseTestingModule(repository)]).setAuthenticator(security);
  app.http.register({ id: "audit-fixture", access: "authenticated", requiredPermissions: ["audit:read"], method: "GET", match: exactPath("/audit-fixture"), handle: () => ({ status: 200, body: { ok: true } }) });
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
    const passwords: Record<string, string> = {};
    for (const role of ["admin", "member"]) {
      const created = await call(base + "/api/v1/auth/users", { method: "POST", headers: { cookie: root }, body: JSON.stringify({ personnelId: role, roles: [role] }) });
      assert.equal(created.status, 201); userIds[role] = created.body.id;
      passwords[role] = created.body.initialPassword;
      assert.equal(created.body.passwordHash, undefined);
    }
    const member = await login("member", passwords.member!), admin = await login("admin", passwords.admin!);
    const taskPath = base + `/api/v1/management/tasks/${task.id}`;
    const patch = (cookie: string, body: Record<string, unknown>) => call(taskPath, { method: "PATCH", headers: { cookie }, body: JSON.stringify({ targetId: "app-neewer-home-ios", ...body }) });
    const advance = async (cookie: string) => call(taskPath + "/advance", { method: "POST", headers: { cookie }, body: JSON.stringify({ targetId: task.linkedTargets[0], expectedUpdatedAt: (await repository.findCandidate(task.id))!.updatedAt }) });
    assert.equal((await call(taskPath, { method: "PATCH", body: "invalid" })).status, 401);
    assert.equal((await call(taskPath, { method: "PATCH", headers: { cookie: member }, body: "invalid" })).status, 400);
    for (const cookie of [root, admin]) {
      for (const progress of ["test-ready", "to-submit", "release-flow"]) {
        assert.equal((await patch(cookie, { progress })).status, 400);
      }
      assert.equal((await patch(member, { progressStatus: "completed" })).status, 400);
      assert.equal((await patch(cookie, { progressStatus: "completed" })).status, 400);
      assert.equal((await advance(cookie)).status, 200);
    }
    for (const progress of ["test-running", "pre-release-running", "install-running"]) {
      assert.equal((await repository.findCandidate(task.id))!.currentProgress, progress);
      for (const progressStatus of ["blocked", "paused", "completed", "in-progress"]) {
        const changed = await patch(member, { progressStatus, blockers: progressStatus === "paused" ? ["插入需求"] : [] });
        assert.equal(changed.status, 200, progressStatus);
        assert.equal(changed.body.currentProgress, progress);
        assert.equal(changed.body.progressStatus, progressStatus);
      }
      if (progress !== "install-running") {
        assert.equal((await patch(member, { progressStatus: "completed" })).status, 200);
        assert.equal((await advance(admin)).status, 200);
      }
    }
    assert.equal((await patch(member, { progressStatus: "paused" })).status, 400);
    for (const percent of [-1, 101, 80.5, "80", null, true, {}]) assert.equal((await patch(member, { progressPercent: percent })).status, 400);
    const partial = await patch(member, { progressPercent: 80 });
    assert.equal(partial.status, 200);
    assert.equal(partial.body.progressPercent, 80);
    const completed = await patch(member, { progressPercent: 100 });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.progressStatus, "completed");
    assert.equal((await patch(member, { progressPercent: 20, progressStatus: "completed" })).status, 400);
    const before = await repository.findCandidate(task.id);
    for (const forbidden of [{ progress: "release-flow" }, { progress: "test-running", progressStatus: "completed" }, { owner: "他人" }, { linkedTargets: [] }, { assignees: { ownerId: "admin", supportIds: [], relatedIds: [] } }]) {
      assert.equal((await patch(member, forbidden)).status, "progress" in forbidden ? 400 : 403);
    }
    assert.deepEqual(await repository.findCandidate(task.id), before);
    const checks = [
      ["POST", "/api/v1/management/tasks"], ["DELETE", "/api/v1/management/tasks/task-1"],
      ["GET", "/api/v1/management/personnel"], ["PATCH", "/api/v1/management/targets"],
      ["GET", "/api/v1/auth/groups"], ["POST", "/api/v1/auth/users"],
    ] as const;
    for (const [method, path] of checks) {
      assert.equal((await call(base + path, { method, body: method === "GET" ? undefined : "not-json" })).status, 401, path);
      assert.equal((await call(base + path, { method, headers: { cookie: member }, body: method === "GET" ? undefined : "not-json" })).status, 403, path);
    }
    assert.equal((await call(base + "/api/v1/management/board", { headers: { cookie: member } })).status, 200);
    const personnelBefore = await repository.listPersonnel();
    const identityRoutes = [
      ["GET", "/api/v1/management/targets"], ["PATCH", "/api/v1/management/targets"],
      ["DELETE", "/api/v1/management/targets/app-neewer-home-ios"],
      ["GET", "/api/v1/management/compatibility-matrix"], ["PATCH", "/api/v1/management/compatibility-matrix"],
      ["POST", "/api/v1/management/projects"], ["PATCH", `/api/v1/management/projects/${project.id}`],
      ["DELETE", `/api/v1/management/projects/${project.id}`], ["PATCH", "/api/v1/management/projects/order"],
      ["PATCH", `/api/v1/management/projects/${project.id}/regression-scope`],
      ["GET", "/api/v1/management/personnel"], ["GET", "/api/v1/management/personnel/lookup?name=admin"],
      ["GET", "/api/v1/management/personnel/sync/missing"], ["POST", "/api/v1/management/personnel/sync"],
      ["POST", "/api/v1/management/personnel"], ["POST", "/api/v1/management/personnel/admin/refresh"],
      ["DELETE", "/api/v1/management/personnel/admin"], ["GET", "/api/v1/auth/users"], ["POST", "/api/v1/auth/users"],
      ["PATCH", `/api/v1/auth/users/${userIds.admin}/roles`], ["GET", "/api/v1/auth/groups"],
      ["POST", "/api/v1/auth/groups"], ["PATCH", "/api/v1/auth/groups/missing"], ["DELETE", "/api/v1/auth/groups/missing"],
    ] as const;
    for (const cookie of [undefined, member, admin]) for (const [method, path] of identityRoutes) {
      const result = await call(base + path, { method, headers: cookie ? { cookie } : undefined, body: method === "GET" ? undefined : "invalid" });
      assert.equal(result.status, cookie ? 403 : 401, `${method} ${path}`);
    }
    assert.deepEqual(await repository.listPersonnel(), personnelBefore);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: root } })).status, 200);
    for (const path of ["/api/v1/management/targets", "/api/v1/management/compatibility-matrix"]) {
      assert.equal((await call(base + path, { headers: { cookie: root } })).status, 200);
    }
    assert.equal((await call(base + "/api/v1/auth/groups", { headers: { cookie: admin } })).status, 403);
    assert.equal((await call(base + "/audit-fixture", { headers: { cookie: admin } })).status, 403);
    const obsolete = await call(base + "/api/v1/auth/groups", { method: "POST", headers: { cookie: root }, body: JSON.stringify({ name: "旧授权", permissions: ["audit:read", "task:create", "task:progress:write", "task:content:write"] }) });
    assert.equal(obsolete.status, 400, "obsolete group grants cannot be submitted by an old page");
    const created = await call(base + "/api/v1/auth/groups", { method: "POST", headers: { cookie: root }, body: JSON.stringify({ name: "白名单", permissions: ["audit:read"] }) });
    assert.equal(created.status, 201);
    const groupPath = base + "/api/v1/auth/groups/" + created.body.id;
    assert.equal((await call(groupPath, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ memberIds: Object.values(userIds) }) })).status, 200);
    assert.equal((await call(base + "/audit-fixture", { headers: { cookie: member } })).status, 200);
    assert.equal((await call(base + "/audit-fixture", { headers: { cookie: admin } })).status, 200);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: admin } })).status, 403);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: member } })).status, 403);
    assert.equal((await call(base + "/api/v1/management/tasks", { method: "POST", headers: { cookie: member }, body: "invalid" })).status, 403);
    for (const patch of [{ progress: "test-running" }, { owner: "人" }, { testSupports: [] }, { developers: [] }]) {
      assert.equal((await call(base + "/api/v1/management/tasks/missing", { method: "PATCH", headers: { cookie: member }, body: JSON.stringify(patch) })).status, "progress" in patch ? 400 : 403);
    }
    assert.equal((await call(groupPath, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ permissions: ["identity:manage"] }) })).status, 400);
    assert.equal((await call(groupPath, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ permissions: [123] }) })).status, 400);
    assert.equal((await call(base + "/api/v1/auth/users", { method: "POST", headers: { cookie: root, origin: "https://evil.example", "sec-fetch-site": "cross-site" }, body: "invalid" })).status, 403);
    assert.equal((await call(base + "/api/v1/auth/login", { method: "POST", headers: { origin: "null" }, body: "invalid" })).status, 403);
    assert.equal((await call(groupPath, { method: "DELETE", headers: { cookie: root } })).status, 204);
    assert.equal((await call(base + "/audit-fixture", { headers: { cookie: member } })).status, 403);
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: member } })).status, 403);
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: admin } })).status, 403);
    assert(await repository.findCandidate(task.id));
    assert(await repository.readAttachment("attachment"));
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: root } })).status, 200);
    assert.equal(await repository.findCandidate(task.id), undefined);
    assert.equal(await repository.readAttachment("attachment"), undefined);
    assert.equal((await call(base + `/api/v1/management/tasks/${task.id}`, { method: "DELETE", headers: { cookie: root } })).status, 404);
    const rootId = (await call(base + "/api/v1/auth/me", { headers: { cookie: root } })).body.user.id;
    assert.equal((await call(base + `/api/v1/auth/users/${rootId}/roles`, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ roles: ["member"] }) })).status, 400);
    assert.equal((await call(base + `/api/v1/auth/users/${userIds.admin}/roles`, { method: "PATCH", headers: { cookie: root }, body: JSON.stringify({ roles: ["member"] }) })).status, 200);
    assert.equal((await call(base + "/api/v1/management/personnel", { headers: { cookie: admin } })).status, 403);
    assert.equal((await call(base + "/api/v1/auth/logout", { method: "POST", headers: { cookie: member } })).status, 204);
    assert.equal((await call(base + "/api/v1/management/board", { headers: { cookie: member } })).status, 401);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});


it("restricts password resets to super admins and requires a new password before any protected route", async () => {
  const repository = new InMemorySecurityRepository();
  const service = new SecurityService({ ...auth, bootstrapUsername: "root", bootstrapPassword: "root-password-123" }, repository);
  const app = createRelayApplication([createSecurityModule(service)]).setAuthenticator(service);
  for (const path of ["/protected", "/reports/qa"]) app.http.register({ id: path, method: "GET", access: "authenticated", match: exactPath(path), handle: () => ({ status: 200, body: { ok: true } }) });
  await app.initialize();
  const member = newAuthUser({ username: "member", displayName: "成员", passwordHash: hashPassword("member-password-123"), roles: ["member"], active: true });
  const admin = newAuthUser({ username: "admin", displayName: "管理员", passwordHash: hashPassword("admin-password-123"), roles: ["admin"], active: true });
  await repository.saveUser(member); await repository.saveUser(admin);
  const server = createRelayHttpServer(config, app).listen(0, "127.0.0.1");
  await once(server, "listening"); const address = server.address(); assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const post = (path: string, body: unknown, cookie?: string) => call(base + path, { method: "POST", headers: cookie ? { cookie } : {}, body: JSON.stringify(body) });
  const cookie = (response: Awaited<ReturnType<typeof call>>) => String(response.headers["set-cookie"]?.[0]).split(";")[0]!;
  try {
    const rootLogin = await post("/api/v1/auth/login", { username: "root", password: "root-password-123" });
    const root = cookie(rootLogin);
    const adminCookie = cookie(await post("/api/v1/auth/login", { username: "admin", password: "admin-password-123" }));
    const memberCookie = cookie(await post("/api/v1/auth/login", { username: "member", password: "member-password-123" }));
    const path = `/api/v1/auth/users/${member.id}/password-reset`, input = { operationId: randomUUID(), expectedVersion: 0 };
    assert.equal((await post(path, input)).status, 401);
    for (const session of [adminCookie, memberCookie]) {
      assert.equal((await post(path, input, session)).status, 403);
      assert.equal((await call(base + path + "/" + input.operationId, { headers: { cookie: session } })).status, 403);
    }
    assert.equal((await post(path, { ...input, password: "manual-password" }, root)).status, 400);
    assert.equal((await post(path, { ...input, expectedVersion: "0" }, root)).status, 400);
    assert.equal((await call(base + path, { method: "POST", headers: { cookie: root, origin: "https://untrusted.example" }, body: JSON.stringify(input) })).status, 403);
    assert.equal((await post(`/api/v1/auth/users/${rootLogin.body.user.id}/password-reset`, input, root)).status, 400);
    const reset = await post(path, input, root);
    assert.equal(reset.status, 200); assert.equal(reset.headers["cache-control"], "no-store");
    assert.equal(reset.body.account.passwordChangeRequired, true);
    assert.equal((await call(base + "/protected", { headers: { cookie: memberCookie } })).status, 401);
    const duplicate = await post(path, input, root);
    assert.equal(duplicate.status, 409); assert.equal(duplicate.body.code, "RESET_ALREADY_APPLIED");
    const conflict = await post(path, { ...input, operationId: randomUUID() }, root);
    assert.equal(conflict.status, 409); assert.equal(conflict.body.code, "PASSWORD_VERSION_CONFLICT");
    const receipt = await call(base + path + "/" + input.operationId, { headers: { cookie: root } });
    assert.equal(receipt.body.applied, true); assert.equal(receipt.body.temporaryPassword, undefined);
    assert.equal((await post("/api/v1/auth/login", { username: "member", password: "member-password-123" })).status, 401);
    const temporaryLogin = await post("/api/v1/auth/login", { username: "member", password: reset.body.temporaryPassword });
    const temporaryCookie = cookie(temporaryLogin);
    assert.equal(temporaryLogin.body.user.passwordChangeRequired, true);
    assert.deepEqual(temporaryLogin.body.permissions, []);
    assert.equal((await call(base + "/api/v1/auth/me", { headers: { cookie: temporaryCookie } })).body.user.passwordChangeRequired, true);
    const blocked = await call(base + "/protected", { headers: { cookie: temporaryCookie } });
    assert.equal(blocked.status, 403); assert.equal(blocked.body.code, "PASSWORD_CHANGE_REQUIRED");
    for (const report of ["/reports/qa"]) assert.equal((await call(base + report, { headers: { cookie: temporaryCookie } })).status, 302);
    assert.equal((await post("/api/v1/auth/password", { currentPassword: "wrong", newPassword: "my-new-password-123" }, temporaryCookie)).status, 400);
    assert.equal((await post("/api/v1/auth/password", { currentPassword: reset.body.temporaryPassword, newPassword: "my-new-password-123" }, temporaryCookie)).status, 204);
    assert.equal((await call(base + "/protected", { headers: { cookie: temporaryCookie } })).status, 401);
    const login = await post("/api/v1/auth/login", { username: "member", password: "my-new-password-123" });
    assert.equal(login.body.user.passwordChangeRequired, false);
    assert.equal((await call(base + "/protected", { headers: { cookie: cookie(login) } })).status, 200);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); }
});
