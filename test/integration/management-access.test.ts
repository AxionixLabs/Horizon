import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { createDefaultRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../../src/server.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";

it("authenticates management operations before parsing bodies or accessing queues and requires a session for report data", async () => {
  const token = "test-admin-secret".repeat(3);
  const config = { ...qaAppConfig, access: { trustedWebhookIps: [] }, auth: { sessionTtlMs: 3600000, cookieName: "platform_session", secureCookie: false, bootstrapUsername: "admin", bootstrapPassword: "test-admin-password" } };
  const app = createDefaultRelayApplication(config), server = createRelayServer(config, app);
  await app.initialize();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(base + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "test-admin-password" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";", 1)[0]!;
  try {
    for (const path of ["/api/v1/notifications/tasks/missing/retry", "/api/v1/notifications/tasks/missing/cancel",
      "/api/v1/notifications/failures/retry", "/api/v1/reports/qa/preview-ai", "/api/v1/sync/web-tasks/preview-ai"]) {
      assert.equal((await fetch(base + path, { method: "POST", body: "invalid-json" })).status, 401);
      assert.equal((await fetch(base + path, { method: "POST", body: "invalid-json", headers: { authorization: `Bearer ${token}` } })).status, 401);
      assert.equal((await fetch(base + path, { method: "POST", body: "invalid-json", headers: { cookie } })).status, 400);
    }
    assert.equal((await fetch(base + "/api/v1/notifications/tasks/missing/retry", { method: "POST", headers: { cookie } })).status, 404);
    const rejected = await fetch(base + "/webhook", { method: "POST", headers: { "x-gitlab-event": "Push Hook" }, body: "{}" });
    assert.equal(rejected.status, 401);
    assert.deepEqual(await app.capabilities.invoke("audit.events.query", {}), []);
    const reportRedirect = await fetch(base + "/reports/qa?profile=web&date=2026-09-22", { redirect: "manual" });
    assert.equal(reportRedirect.status, 302);
    assert.equal(reportRedirect.headers.get("location"), "/management?returnTo=%2Freports%2Fqa%3Fprofile%3Dweb%26date%3D2026-09-22");
    const testReportRedirect = await fetch(base + "/api/v1/test-reports/report-login-test/page", { redirect: "manual" });
    assert.equal(testReportRedirect.status, 302);
    assert.equal(testReportRedirect.headers.get("location"), "/management?returnTo=%2Fapi%2Fv1%2Ftest-reports%2Freport-login-test%2Fpage");
    assert.equal((await fetch(base + "/api/v1/test-reports/report-login-test")).status, 401);
    assert.equal((await fetch(base + "/api/v1/test-reports/list")).status, 401);
    assert.equal((await fetch(base + "/api/v1/test-reports/list", { headers: { cookie } })).status, 200);
    const weeklyRedirect = await fetch(base + "/weekly-reports?connectionId=00000000-0000-0000-0000-000000000000", { redirect: "manual" });
    assert.equal(weeklyRedirect.status, 404);
    assert.equal(weeklyRedirect.headers.get("location"), null);
    for (const path of ["status", "config", "preview", "apply", "mcp-repair/start", "mcp-repair/poll"]) {
      const method = ["status", "config"].includes(path) ? "GET" : "POST";
      assert.equal((await fetch(`${base}/api/v1/weekly-reports/${path}`, { method, headers: { cookie } })).status, 404);
    }
    assert.equal((await fetch(base + "/reports/qa?profile=web", { headers: { cookie } })).status, 200);
    assert.equal((await fetch(base + "/api/v1/runtime")).status, 200);
    const management = await fetch(base + "/management");
    assert.equal(management.status, 200);
    const managementPolicy = management.headers.get("content-security-policy")!;
    assert.match(managementPolicy, /script-src 'self'/);
    assert.doesNotMatch(managementPolicy, /unsafe-eval|script-src[^;]*unsafe-inline/);
    const managementBody = await management.text();
    assert.match(managementBody, /Horizon · 集成工作平台/);
    assert.match(managementBody, /<script type="module"[^>]+src="\/management\/assets\//);
    assert.doesNotMatch(managementBody, /const initial|localStorage|nonce=/);
    const settings = await fetch(base + "/management?view=settings");
    assert.equal(settings.status, 200);
    assert.equal(await settings.text(), managementBody);

    const initialBoardResponse = await fetch(base + "/api/v1/management/board", { headers: { cookie } });
    const initialBoard = await initialBoardResponse.json() as { projects: Array<{ id: string; name: string }> };
    assert.deepEqual(initialBoard.projects, []);
    const targetsResponse = await fetch(base + "/api/v1/management/targets", {
      method: "PATCH", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ targets: [{ id: "app-configurable-android", name: "可配置项目", kind: "app", platform: "android", enabled: true }] }),
    });
    assert.equal(targetsResponse.status, 200);
    const boardResponse = await fetch(base + "/api/v1/management/board", { headers: { cookie } });
    const board = await boardResponse.json() as { projects: Array<{ id: string; name: string }> };
    const project = board.projects[0];
    assert.ok(project);
    const renamedResponse = await fetch(base + "/api/v1/management/projects/" + encodeURIComponent(project.id), {
      method: "PATCH", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "管理测试项目" }),
    });
    assert.equal(renamedResponse.status, 200);
    assert.equal((await renamedResponse.json()).name, "管理测试项目");
    const restored = await app.capabilities.invoke("test-management.project.rename", { id: project.id, name: project.name });
    assert.equal((restored as { name: string }).name, project.name);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
  }
});
