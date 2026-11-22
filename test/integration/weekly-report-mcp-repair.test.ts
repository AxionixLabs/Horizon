import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import type { Config } from "../../src/config.js";
import { createRelayApplication } from "../../src/application.js";
import { loadDingTalkMcpSessionConfig } from "../../src/dingtalk-mcp/config.js";
import { createWeeklyReportModule } from "../../src/weekly-report/module.js";
import { InMemoryWeeklyReportRepository } from "../../src/weekly-report/repository.js";
import { decryptConnectionUrl } from "../../src/weekly-report/crypto.js";

const sessionConfig = loadDingTalkMcpSessionConfig({ DINGTALK_MCP_SESSION_ENABLED: "true",
  DINGTALK_MCP_SESSION_KEY: Buffer.alloc(32, 4).toString("base64") })!;
const weeklyConfig = { enabled: true, encryptionKey: randomBytes(32) };
const config: Config = {
  host: "127.0.0.1", port: 0, dingTalkAccessToken: "", dingTalkSecret: "", timeoutMs: 1_000,
  storage: { driver: "memory", databaseUrl: "" },
  notificationQueue: { driver: "inline", redisUrl: "redis://127.0.0.1:6379", name: "test", attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  weeklyReport: weeklyConfig, dingTalkMcpSession: sessionConfig,
};

it("supports QR MCP repair before and after a weekly connection is saved", async () => {
  const previousFetch = globalThis.fetch;
  let loginPolls = 0;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.includes("challenge.htm")) return new Response(null, { status: 302,
      headers: { "set-cookie": "login=one; Domain=.dingtalk.com; Path=/; Secure" } });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=repair-code" });
    if (url.endsWith("/login_with_qr")) {
      loginPolls++;
      return Response.json({ success: true, result: { pass: true } },
        { headers: { "set-cookie": "session=two; Domain=.dingtalk.com; Path=/; Secure" } });
    }
    if (url.includes("/oauth2/confirm_auth")) return Response.json({ url: "https://aihub.dingtalk.com/mcp/used/detail?instanceId=5217696" });
    if (url.includes("/mcp/used/detail")) return Response.json({ success: true,
      result: { instanceId: 5217696, name: "Table", mcpStatus: "ENABLED", status: "ENABLED", expired: false,
        mcpURL: "https://mcp-gw.dingtalk.com/server/refreshed?key=fresh-private" } });
    if (url === "https://mcp-gw.dingtalk.com/server/refreshed?key=fresh-private") {
      if (init?.method === "DELETE") return new Response(null, { status: 200 });
      const body = JSON.parse(String(init?.body));
      if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id,
        result: { protocolVersion: "2025-03-26" } }, { headers: { "Mcp-Session-Id": "repair-session" } });
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    }
    throw new Error(`unexpected URL ${url}`);
  }) as typeof fetch;
  const repository = new InMemoryWeeklyReportRepository();
  const app = createRelayApplication([createWeeklyReportModule(config, repository)]);
  try {
    const route = (path: string) => app.http.resolve("POST", path)!.handle;
    const request = (path: string, body: unknown) => route(path)({ method: "POST", url: new URL(`http://localhost${path}`),
      headers: { host: "localhost" }, body, remoteAddress: "127.0.0.1" });
    const anonymousStarted = await request("/api/v1/weekly-reports/mcp-repair/start", {});
    assert.equal(anonymousStarted.status, 200);
    const anonymousBody = anonymousStarted.body as { repairId: string };
    const anonymousPolled = await request("/api/v1/weekly-reports/mcp-repair/poll", { repairId: anonymousBody.repairId });
    assert.equal(anonymousPolled.status, 200);
    assert.deepEqual(anonymousPolled.body, { status: "authenticated", expiresAt: (anonymousPolled.body as { expiresAt: string }).expiresAt,
      url: "https://mcp-gw.dingtalk.com/server/refreshed?key=fresh-private" });
    const configured = await request("/api/v1/weekly-reports/config", { name: "扫码人", group: "AI组", position: "AI测试",
      url: "https://mcp-gw.dingtalk.com/server/old?key=old-private" });
    assert.equal(configured.status, 201);
    const connectionId = (configured.body as { id: string }).id;
    const profileRoute = app.http.resolve("GET", "/api/v1/weekly-reports/config")!;
    const profile = await profileRoute.handle({ method: "GET", url: new URL(`http://localhost/api/v1/weekly-reports/config?connectionId=${connectionId}`),
      headers: { host: "localhost" }, body: {}, remoteAddress: "127.0.0.1" });
    assert.deepEqual(profile.body, { id: connectionId, name: "扫码人", group: "AI组", position: "AI测试", updatedAt: (configured.body as { updatedAt: string }).updatedAt });
    const started = await request("/api/v1/weekly-reports/mcp-repair/start", { connectionId });
    assert.equal(started.status, 200);
    const startedBody = started.body as { repairId: string; qrDataUrl: string };
    assert.match(startedBody.qrDataUrl, /^data:image\/png;base64,/);
    const polled = await request("/api/v1/weekly-reports/mcp-repair/poll", { connectionId, repairId: startedBody.repairId });
    assert.equal(polled.status, 200);
    assert.deepEqual(polled.body, { status: "authenticated", expiresAt: (polled.body as { expiresAt: string }).expiresAt, connectionId,
      url: "https://mcp-gw.dingtalk.com/server/refreshed?key=fresh-private" });
    assert.equal(loginPolls, 2);
    const saved = await repository.getConnection(connectionId);
    assert(saved);
    assert.equal(decryptConnectionUrl(saved!.encryptedUrl, weeklyConfig), "https://mcp-gw.dingtalk.com/server/refreshed?key=fresh-private");
    const page = await app.http.resolve("GET", "/weekly-reports")!.handle({ method: "GET", url: new URL("http://localhost/weekly-reports"),
      headers: {}, body: {} });
    assert.equal(page.status, 302);
    assert.equal(page.headers?.location, "/management#weekly");
    const linked = await app.http.resolve("GET", "/weekly-reports")!.handle({ method: "GET", url: new URL(`http://localhost/weekly-reports?connectionId=${connectionId}&key=never-forward`), headers: {}, body: {} });
    assert.equal(linked.headers?.location, `/management?connectionId=${connectionId}#weekly`);
    const invalidLink = await app.http.resolve("GET", "/weekly-reports")!.handle({ method: "GET", url: new URL("http://localhost/weekly-reports?connectionId=invalid"), headers: {}, body: {} });
    assert.equal(invalidLink.headers?.location, "/management#weekly");
    const status = await app.http.resolve("GET", "/api/v1/weekly-reports/status")!.handle({ method: "GET", url: new URL("http://localhost/api/v1/weekly-reports/status"), headers: {}, body: {} });
    assert.equal((status.body as { repairAvailable: boolean }).repairAvailable, true);
  } finally {
    globalThis.fetch = previousFetch;
    await app.dispose();
  }
});
