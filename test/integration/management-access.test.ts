import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { createDefaultRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../../src/server.js";
import { qaAppConfig } from "../helpers/qa-snapshot-fixture.js";

it("authenticates management operations before parsing bodies or accessing queues and leaves read-only reports available", async () => {
  const token = "test-admin-secret".repeat(3);
  const config = { ...qaAppConfig, access: { adminToken: token, trustedWebhookIps: [] } };
  const app = createDefaultRelayApplication(config), server = createRelayServer(config, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const path of ["/api/v1/notifications/tasks/missing/retry", "/api/v1/notifications/tasks/missing/cancel",
      "/api/v1/notifications/failures/retry", "/api/v1/reports/qa/preview-ai", "/api/v1/sync/web-tasks/preview-ai"]) {
      assert.equal((await fetch(base + path, { method: "POST", body: "invalid-json" })).status, 401);
      assert.equal((await fetch(base + path, { method: "POST", body: "invalid-json", headers: { authorization: `Bearer ${token}` } })).status, 400);
    }
    assert.equal((await fetch(base + "/api/v1/notifications/tasks/missing/retry", { method: "POST", headers: { authorization: `Bearer ${token}` } })).status, 404);
    const rejected = await fetch(base + "/webhook", { method: "POST", headers: { "x-gitlab-event": "Push Hook" }, body: "{}" });
    assert.equal(rejected.status, 401);
    assert.deepEqual(await app.capabilities.invoke("audit.events.query", {}), []);
    assert.equal((await fetch(base + "/reports/qa?profile=web")).status, 200);
    assert.equal((await fetch(base + "/api/v1/runtime")).status, 200);
    const management = await fetch(base + "/management");
    assert.equal(management.status, 200);
    const managementPolicy = management.headers.get("content-security-policy")!;
    assert.match(managementPolicy, /script-src 'self'/);
    assert.doesNotMatch(managementPolicy, /unsafe-eval|script-src[^;]*unsafe-inline/);
    const managementBody = await management.text();
    assert.match(managementBody, /数据与设置中心/);
    assert.match(managementBody, /<script type="module"[^>]+src="\/management\/assets\//);
    assert.doesNotMatch(managementBody, /const initial|localStorage|nonce=/);
    const settings = await fetch(base + "/management?view=settings");
    assert.equal(settings.status, 200);
    assert.equal(await settings.text(), managementBody);

    const initialBoardResponse = await fetch(base + "/api/v1/management/board");
    const initialBoard = await initialBoardResponse.json() as { projects: Array<{ id: string; name: string }> };
    assert.deepEqual(initialBoard.projects, []);
    const targetsResponse = await fetch(base + "/api/v1/management/targets", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ targets: [{ id: "app-configurable-android", name: "可配置项目", kind: "app", platform: "android", enabled: true }] }),
    });
    assert.equal(targetsResponse.status, 200);
    const boardResponse = await fetch(base + "/api/v1/management/board");
    const board = await boardResponse.json() as { projects: Array<{ id: string; name: string }> };
    const project = board.projects[0];
    assert.ok(project);
    const renamedResponse = await fetch(base + "/api/v1/management/projects/" + encodeURIComponent(project.id), {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "管理测试项目" }),
    });
    assert.equal(renamedResponse.status, 200);
    assert.equal((await renamedResponse.json()).name, "管理测试项目");
    const restored = await app.capabilities.invoke("test-management.project.rename", { id: project.id, name: project.name });
    assert.equal((restored as { name: string }).name, project.name);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
  }
});
