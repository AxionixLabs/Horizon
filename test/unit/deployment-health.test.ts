import assert from "node:assert/strict";
import { it } from "node:test";
import { checkDeployment } from "../../src/deployment/health.js";

it("accepts only the requested release with healthy stores, workers and every enabled producer", async t => {
  const healthy: Record<string, unknown> = {
    "/health": { status: "ok" }, "/api/v1/storage/status": { ready: true },
    "/api/v1/notifications/queue": { ready: true, workers: 1, paused: false, recovery: { running: true } },
    "/api/v1/reports/qa/status": { profiles: [{ enabled: true, running: true }, { enabled: false }] },
    "/api/v1/sync/web-tasks/status": { enabled: true, running: true },
    "/api/v1/zentao-statistics/status": { enabled: true, running: true },
    "/api/v1/zentao-webhook/status": { enabled: true, running: true },
    "/api/v1/pipelines/status": { configured: true, running: true },
    "/api/v1/runtime": { releaseId: "release-test", modules: [] },
  };
  let values = structuredClone(healthy), errorStatus = false;
  t.mock.method(globalThis, "fetch", async (input: URL) => Response.json(values[input.pathname], { status: errorStatus ? 503 : 200 }));
  await checkDeployment("http://service.test", "release-test");
  await checkDeployment("http://service.test");
  for (const [path, value] of [
    ["/health", null], ["/health", { status: "failed" }], ["/api/v1/storage/status", { ready: false }],
    ["/api/v1/notifications/queue", { ready: true, workers: 0 }],
    ["/api/v1/notifications/queue", { ready: true, workers: 1, recovery: { running: false } }],
    ["/api/v1/reports/qa/status", { profiles: [{ enabled: true, running: false }] }],
    ["/api/v1/reports/qa/status", {}], ["/api/v1/sync/web-tasks/status", { enabled: true, running: false }],
    ["/api/v1/pipelines/status", { configured: true, running: false }], ["/api/v1/runtime", { releaseId: "previous" }],
    ["/api/v1/zentao-statistics/status", { enabled: true, running: false }],
    ["/api/v1/zentao-webhook/status", { enabled: true, running: false }],
  ] as const) {
    values = { ...healthy, [path]: value };
    await assert.rejects(checkDeployment("http://service.test", "release-test"));
  }
  errorStatus = true;
  await assert.rejects(checkDeployment("http://service.test"), /Deployment health failed/);
});

it("checks the DeskFlow version manifest when the update module is configured", async t => {
  const values: Record<string, unknown> = {
    "/health": { status: "ok" }, "/api/v1/storage/status": { ready: true },
    "/api/v1/notifications/queue": { ready: true, workers: 1, paused: false },
    "/api/v1/reports/qa/status": { profiles: [] }, "/api/v1/sync/web-tasks/status": {},
    "/api/v1/pipelines/status": {}, "/api/v1/zentao-statistics/status": {}, "/api/v1/zentao-webhook/status": {},
    "/api/v1/runtime": { releaseId: "release-test", modules: ["deskflow-update"] },
    "/deskflow/Version": { updateAvailable: true, latestVersion: "0.2.1" },
  };
  t.mock.method(globalThis, "fetch", async (input: URL) => Response.json(values[input.pathname]));
  await checkDeployment("http://service.test", "release-test");
  values["/deskflow/Version"] = { latestVersion: "0.2.1" };
  await assert.rejects(checkDeployment("http://service.test", "release-test"), /DeskFlow update endpoint/);
});
