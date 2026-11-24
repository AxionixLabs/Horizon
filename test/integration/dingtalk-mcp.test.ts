import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { loadDingTalkMcpSessionConfig } from "../../src/dingtalk-mcp/config.js";
import { createDingTalkMcpSessionModule } from "../../src/dingtalk-mcp/module.js";
import { DingTalkMcpSessionService } from "../../src/dingtalk-mcp/service.js";
import { createRelayServer } from "../../src/server.js";

const settings = loadDingTalkMcpSessionConfig({ DINGTALK_MCP_SESSION_ENABLED: "true",
  DINGTALK_MCP_SESSION_KEY: Buffer.alloc(32, 2).toString("base64") })!;
const cookie = { name: "account", value: "private-cookie", domain: ".dingtalk.com", path: "/", expires: -1, secure: true };
const store = { read: async () => [cookie], write: async () => undefined };
const payload = { success: true, result: { instanceId: 5217696, name: "Table", mcpStatus: "ENABLED", status: "ENABLED",
  expired: false, mcpURL: "https://mcp-gw.dingtalk.com/server/test?key=private" } };

it("merges concurrent refreshes, recovers from expired sessions and never includes credentials in status", async () => {
  let calls = 0;
  let expire = false;
  let finish!: () => void;
  const gate = new Promise<void>(done => { finish = done; });
  const service = new DingTalkMcpSessionService(settings, store, async () => {
    calls++; await gate; return expire ? new Response(null, { status: 302 }) : Response.json(payload);
  });
  assert.equal(service.status().state, "idle");
  const first = service.refresh();
  const second = service.refresh();
  assert.equal(first, second);
  assert.equal(service.status().state, "checking");
  finish();
  await first;
  assert.equal(calls, 1);
  assert.equal(service.status().state, "ready");
  assert.doesNotMatch(JSON.stringify(service.status()), /private|mcp-gw|account/);
  expire = true;
  await assert.rejects(service.refresh(), /login_required/);
  assert.equal(service.status().state, "login_required");
  expire = false;
  assert.equal((await service.refresh()).name, "Table");
  await service.close();
  await assert.rejects(service.refresh(), /stopped/);
});

it("waits for cancellation and does not let a late success overwrite shutdown", async () => {
  let finish!: () => void;
  const gate = new Promise<void>(done => { finish = done; });
  const service = new DingTalkMcpSessionService(settings, store, async () => { await gate; return Response.json(payload); });
  const pending = service.refresh();
  const rejected = assert.rejects(pending, /stopped/);
  const closing = service.close();
  finish();
  await Promise.all([rejected, closing]);
  assert.equal(service.status().state, "stopped");
  const broken = new DingTalkMcpSessionService(settings, { ...store, read: async () => { throw new Error("secret path"); } });
  await assert.rejects(broken.refresh(), /session_unavailable/);
  await broken.close();
});

it("protects every HTTP route, keeps status offline and returns only fresh addresses", async () => {
  let calls = 0;
  let expire = false;
  const service = new DingTalkMcpSessionService(settings, store, async () => {
    calls++; return expire ? new Response(null, { status: 302 }) : Response.json(payload);
  });
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "admin", AUTH_BOOTSTRAP_PASSWORD: "test-admin-password" }));
  const app = createRelayApplication([createSecurityModule(security), createDingTalkMcpSessionModule(settings, service)]).setAuthenticator(security);
  await app.initialize();
  await service.refresh();
  const config: Config = { host: "127.0.0.1", port: 0, dingTalkAccessToken: "", dingTalkSecret: "", timeoutMs: 1_000,
    storage: { driver: "memory", databaseUrl: "" }, notificationQueue: { driver: "inline", redisUrl: "", name: "test", attempts: 1, backoffMs: 1, workerConcurrency: 1 },
    access: { trustedWebhookIps: [] } };
  const server = createRelayServer(config, app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/integrations/dingtalk-mcp`;
  const session = await security.login("admin", "test-admin-password");
  const headers = { cookie: session.cookie.split(";", 1)[0]! };
  try {
    for (const [path, method] of [["status", "GET"], ["endpoint", "GET"], ["refresh", "POST"]]) {
      assert.equal((await fetch(`${base}/${path}`, { method })).status, 401);
    }
    const previous = calls;
    const status = await fetch(`${base}/status`, { headers });
    assert.equal(calls, previous);
    assert.doesNotMatch(await status.text(), /private|mcp-gw/);
    assert.equal(status.headers.get("cache-control"), "no-store");
    const endpoint = await fetch(`${base}/endpoint`, { headers });
    assert.equal((await endpoint.json()).url, payload.result.mcpURL);
    assert.equal(endpoint.headers.get("cache-control"), "no-store");
    const refreshed = await fetch(`${base}/refresh`, { method: "POST", headers });
    assert.doesNotMatch(await refreshed.text(), /private|mcp-gw/);
    expire = true;
    const expired = await fetch(`${base}/endpoint`, { headers });
    assert.equal(expired.status, 409);
    assert.equal((await expired.json()).error, "login_required");
  } finally {
    await new Promise<void>(done => server.close(() => done()));
    await app.dispose();
  }
  assert.equal(app.http.resolve("GET", "/api/v1/integrations/dingtalk-mcp/status"), undefined);
});
