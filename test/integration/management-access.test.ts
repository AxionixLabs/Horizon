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
    assert.match(management.headers.get("content-security-policy")!, /img-src data:/);
    assert.match(await management.text(), /data:image\/png;base64,/);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose();
  }
});
