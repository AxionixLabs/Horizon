import assert from "node:assert/strict";
import { it } from "node:test";
import { checkDeployment, DeploymentAuthenticationError, deploymentFailureMessage } from "../../src/deployment/health.js";

it("accepts only the requested release with healthy stores, workers and every enabled producer", async t => {
  const healthy: Record<string, unknown> = {
    "/health": { status: "ok" }, "/api/v1/storage/status": { ready: true },
    "/api/v1/notifications/queue": { ready: true, workers: 1, paused: false, recovery: { running: true } },
    "/api/v1/reports/qa/status": { profiles: [{ enabled: true, running: true }, { enabled: false }] },
    "/api/v1/sync/web-tasks/status": { enabled: true, running: true },
    "/api/v1/zentao-statistics/status": { enabled: true, running: true },
    "/api/v1/zentao-webhook/status": { enabled: true, running: true },
    "/api/v1/pipelines/status": { configured: true, running: true },
    "/api/v1/management/phone-loans/status": { ready: true, notificationsEnabled: true, running: true },
    "/api/v1/runtime": { releaseId: "release-test", modules: ["phone-loans"] },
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
    ["/api/v1/management/phone-loans/status", { ready: false }],
    ["/api/v1/management/phone-loans/status", { ready: true, notificationsEnabled: true, running: false }],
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
    "/deskflow/Version": { updateAvailable: true, latestVersion: "0.2.1",
      downloadUrl: "https://updates.test/iris.zip", sha256: "a".repeat(64), size: 100 },
  };
  let unavailable = false;
  t.mock.method(globalThis, "fetch", async (input: URL) => Response.json(values[input.pathname], {
    status: unavailable && input.pathname === "/deskflow/Version" ? 503 : 200,
  }));
  await checkDeployment("http://service.test", "release-test");
  values["/deskflow/Version"] = { updateAvailable: false, latestVersion: "0.0.0" };
  await checkDeployment("http://service.test", "release-test");
  for (const bad of [
    { latestVersion: "0.2.1" },
    { updateAvailable: true, latestVersion: "0.2.1" },
    { updateAvailable: true, latestVersion: "0.2.1", downloadUrl: "https://updates.test/iris.zip", sha256: "broken" },
    { updateAvailable: true, latestVersion: "0.0.0", downloadUrl: "https://updates.test/iris.zip", sha256: "a".repeat(64) },
    { updateAvailable: false, latestVersion: "0.2.1" },
  ]) {
    values["/deskflow/Version"] = bad;
    await assert.rejects(checkDeployment("http://service.test", "release-test"), /DeskFlow update endpoint/);
  }
  unavailable = true;
  await assert.rejects(checkDeployment("http://service.test", "release-test"), (error: unknown) => {
    assert.equal(deploymentFailureMessage(error), "Deployment health failed: /deskflow/Version?currentVersion=0.0.0 (HTTP 503)");
    return true;
  });
});

it("hides unexpected transport and response errors from deployment logs", async t => {
  for (const failure of [new Error("https://private.test?key=secret"), new SyntaxError("response contained secret"), "secret", undefined]) {
    t.mock.method(globalThis, "fetch", async () => { throw failure; });
    await assert.rejects(checkDeployment("http://service.test", "release-test"), (error: unknown) => {
      assert.equal(deploymentFailureMessage(error), "Deployment readiness check has not passed");
      return true;
    });
  }
  assert.equal(deploymentFailureMessage(new DeploymentAuthenticationError("Deployment login credentials are missing")),
    "Deployment login credentials are missing");
});

it("authenticates status checks and revokes the session after success or failure", async t => {
  const credentials = { username: "deployment-admin", password: "test-password-only" };
  const values: Record<string, unknown> = {
    "/health": { status: "ok" }, "/api/v1/storage/status": { ready: true },
    "/api/v1/notifications/queue": { ready: true, workers: 1 },
    "/api/v1/reports/qa/status": { profiles: [] }, "/api/v1/sync/web-tasks/status": {},
    "/api/v1/pipelines/status": {}, "/api/v1/zentao-statistics/status": {}, "/api/v1/zentao-webhook/status": {},
    "/api/v1/runtime": { releaseId: "release-test", modules: ["deskflow-update"] },
  };
  let denied = false, logins = 0, logouts = 0;
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    if (input.pathname === "/api/v1/auth/login") {
      logins++;
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(String(init.body)), credentials);
      return Response.json({}, { headers: { "set-cookie": "session=test-session; Path=/; HttpOnly" } });
    }
    if (input.pathname === "/deskflow/Version") {
      assert.equal(input.search, "?currentVersion=0.0.0");
      assert.equal(new Headers(init.headers).get("cookie"), null);
      return Response.json({ updateAvailable: false, latestVersion: "0.0.0" });
    }
    assert.equal(new Headers(init.headers).get("cookie"), "session=test-session");
    if (input.pathname === "/api/v1/auth/logout") {
      assert.equal(init.method, "POST");
      logouts++;
      return new Response(null, { status: 204 });
    }
    return Response.json(values[input.pathname], { status: denied ? 403 : 200 });
  });
  await checkDeployment("http://service.test", "release-test", credentials);
  assert.equal(logins, 1); assert.equal(logouts, 1);
  await assert.rejects(checkDeployment("http://service.test", "different-release", credentials), /requested version/);
  assert.equal(logouts, 2);
  denied = true;
  await assert.rejects(checkDeployment("http://service.test", "release-test", credentials), DeploymentAuthenticationError);
  assert.equal(logouts, 3);
});

it("fails closed on missing credentials, rejected login and missing session without exposing credentials", async t => {
  let calls = 0, status = 401;
  const credentials = { username: "deployment-admin", password: "test-secret-not-for-output" };
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    calls++;
    assert.equal(input.pathname, "/api/v1/auth/login");
    return Response.json({ error: credentials.password }, { status });
  });
  await assert.rejects(checkDeployment("http://service.test", "release", {}), DeploymentAuthenticationError);
  assert.equal(calls, 0);
  for (status of [400, 401, 403, 429, 503, 200]) {
    await assert.rejects(checkDeployment("http://service.test", "release", credentials), (error: Error) => {
      assert.doesNotMatch(error.message, /test-secret/);
      assert.equal(error instanceof DeploymentAuthenticationError, status !== 503);
      return true;
    });
  }
  assert.equal(calls, 6);
});
