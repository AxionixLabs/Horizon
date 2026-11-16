import assert from "node:assert/strict";
import { it } from "node:test";
import { loadDingTalkMcpSessionConfig } from "../../src/dingtalk-mcp/config.js";
import { DingTalkQrLoginService } from "../../src/dingtalk-mcp/qr.js";

const settings = loadDingTalkMcpSessionConfig({
  DINGTALK_MCP_SESSION_ENABLED: "true",
  DINGTALK_MCP_SESSION_KEY: Buffer.alloc(32, 3).toString("base64"),
})!;

const detail = {
  success: true,
  result: { instanceId: 5217696, name: "Table", mcpStatus: "ENABLED", status: "ENABLED", expired: false,
    mcpURL: "https://mcp-gw.dingtalk.com/server/test?key=private" },
};

it("generates a pure HTTP QR code, preserves the cookie jar and polls until login", async () => {
  const calls: Array<{ url: string; cookie: string; method: string; body: string }> = [];
  let pollCount = 0;
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, cookie: new Headers(init?.headers).get("cookie") ?? "", method: init?.method ?? "GET",
      body: init?.body === undefined ? "" : String(init.body) });
    if (url.includes("challenge.htm")) return new Response("challenge", { status: 302,
      headers: { "set-cookie": "login=one; Domain=.dingtalk.com; Path=/; Secure" } });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=test-code" },
    { headers: { "set-cookie": "account=two; Domain=.dingtalk.com; Path=/; Secure" } });
    if (url.endsWith("/login_with_qr")) {
      pollCount++;
      return pollCount === 1 ? Response.json({ success: false, errorCode: "11019" })
        : pollCount === 2 ? Response.json({ success: false, errorCode: "11041" })
        : Response.json({ success: true, result: { pass: true, nick: "扫码人", exclusiveUserId: "user-1", exclusiveCorpId: "corp-1" } },
          { headers: { "set-cookie": "session=three; Domain=.dingtalk.com; Path=/; Secure" } });
    }
    if (url.includes("/oauth2/confirm_auth")) return Response.json({ success: true,
      result: { url: "https://aihub.dingtalk.com/mcp/used/detail?instanceId=5217696" } });
    if (url.includes("/mcp/used/detail")) return Response.json(detail);
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  const started = await service.start();
  assert.match(started.id, /^[0-9a-f-]{36}$/);
  assert.match(started.qrDataUrl, /^data:image\/png;base64,/);
  assert.equal((await service.poll(started.id)).status, "waiting");
  assert.equal((await service.poll(started.id)).status, "scanned");
  const authenticated = await service.poll(started.id);
  assert.equal(authenticated.status, "authenticated");
  assert.equal(authenticated.endpoint?.url, detail.result.mcpURL);
  assert.deepEqual(authenticated.profile, { name: "扫码人", userId: "user-1", corpId: "corp-1" });
  assert.ok(calls.find(call => call.url.endsWith("/generate_qrcode"))?.cookie.includes("login=one"));
  assert.ok(calls.find(call => call.url.includes("/mcp/used/detail"))?.cookie.includes("session=three"));
  const confirm = calls.find(call => call.url.includes("/oauth2/confirm_auth"));
  assert.equal(confirm?.method, "POST");
  const confirmBody = new URLSearchParams(confirm?.body ?? "");
  assert.equal(confirmBody.get("client_id"), settings.oauthClientId);
  assert.equal(confirmBody.get("response_type"), "code");
  assert.equal(confirmBody.get("scope"), "openid corpid");
  assert.doesNotMatch(JSON.stringify({ status: authenticated.status, expiresAt: authenticated.expiresAt }), /mcp-gw|private/);
  service.close();
});

it("does not wait for a long-lived challenge response body to close", async () => {
  const challenge = { headers: new Headers(), body: { cancel: () => new Promise<void>(() => undefined) } } as unknown as Response;
  const request: typeof fetch = async input => {
    const url = String(input);
    if (url.includes("challenge.htm")) return challenge;
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=test-code" });
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  const started = await Promise.race([
    service.start(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("challenge body blocked QR generation")), 500)),
  ]);
  assert.match(started.id, /^[0-9a-f-]{36}$/);
  service.close();
});

it("does not wait for a callback redirect body before reading the detail", async () => {
  const hangingRedirect = { status: 302, headers: new Headers({ location: "https://aihub.dingtalk.com/mcp/used/detail?instanceId=5217696" }),
    body: { cancel: () => new Promise<void>(() => undefined) } } as unknown as Response;
  const request: typeof fetch = async input => {
    const url = String(input);
    if (url.includes("challenge.htm")) return new Response(null, { status: 200 });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=test-code" });
    if (url.endsWith("/login_with_qr")) return Response.json({ success: true, result: { pass: true } });
    if (url.includes("/oauth2/confirm_auth")) return Response.json({ success: true,
      result: { url: "https://aihub.dingtalk.com/dingtalk_sso_call_back?code=test-code" } });
    if (url.includes("/dingtalk_sso_call_back")) return hangingRedirect;
    if (url.includes("/mcp/used/detail")) return Response.json(detail);
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  const started = await service.start();
  const authenticated = await Promise.race([
    service.poll(started.id),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("callback body blocked MCP lookup")), 500)),
  ]);
  assert.equal(authenticated.status, "authenticated");
  service.close();
});

it("expires unknown and malformed QR sessions without exposing upstream data", async () => {
  const request: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("challenge.htm")) return new Response(null, { status: 302,
      headers: { "set-cookie": "login=one; Domain=.dingtalk.com; Path=/; Secure" } });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://evil.example/qr?code=private" });
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  await assert.rejects(service.start(), /invalid_response/);
  await assert.rejects(service.poll("not-a-session"), /login_required/);
  service.close();
});

it("follows only DingTalk redirects before reading the instance detail", async () => {
  let detailRequests = 0;
  const request: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("challenge.htm")) return new Response(null, { status: 302,
      headers: { "set-cookie": "login=one; Domain=.dingtalk.com; Path=/; Secure" } });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=test-code" });
    if (url.endsWith("/login_with_qr")) return Response.json({ success: true, result: { pass: true } });
    if (url.includes("/oauth2/confirm_auth")) return Response.json({ url: "https://aihub.dingtalk.com/mcp/used/detail?instanceId=5217696" });
    if (url.includes("/dingtalk_sso_call_back")) throw new Error("callback unavailable in this fixture");
    if (url.includes("/mcp/used/detail")) {
      detailRequests++;
      return new Response(null, { status: 302, headers: { location: "https://login.dingtalk.com/oauth2/callback" } });
    }
    if (url.endsWith("/oauth2/callback")) return Response.json(detail);
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  const started = await service.start();
  const authenticated = await service.poll(started.id);
  assert.equal(authenticated.status, "authenticated");
  assert.equal(detailRequests, 1);
  service.close();
});

it("selects the only organization before completing QR login", async () => {
  let loginCalls = 0;
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("challenge.htm")) return new Response(null, { status: 302 });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=test-code" });
    if (url.endsWith("/login_with_qr")) {
      loginCalls++;
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("exclusiveCorpId"), "");
      return Response.json({ success: true, result: { pass: true, chooseOrganization: true, orgList: [{ corpId: "corp-1" }] } });
    }
    if (url.includes("/oauth2/confirm_auth")) {
      assert.equal(new URLSearchParams(String(init?.body)).get("corpId"), "corp-1");
      return Response.json({ url: "https://aihub.dingtalk.com/mcp/used/detail?instanceId=5217696" });
    }
    if (url.includes("/dingtalk_sso_call_back")) throw new Error("callback unavailable in this fixture");
    if (url.includes("/mcp/used/detail")) return Response.json(detail);
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  const started = await service.start();
  const authenticated = await service.poll(started.id);
  assert.equal(authenticated.status, "authenticated");
  assert.equal(loginCalls, 1);
  service.close();
});

it("maps QR upstream transport failures to a controlled session error", async () => {
  const request: typeof fetch = async input => {
    const url = String(input);
    if (url.includes("challenge.htm")) return new Response(null, { status: 302 });
    if (url.endsWith("/generate_qrcode")) return Response.json({ success: true,
      result: "https://login.dingtalk.com/oauth2/qr_confirm.htm?code=test-code" });
    if (url.endsWith("/login_with_qr")) throw new Error("network details must stay private");
    throw new Error(`unexpected request ${url}`);
  };
  const service = new DingTalkQrLoginService(settings, request);
  const started = await service.start();
  await assert.rejects(service.poll(started.id), /upstream_unavailable/);
  service.close();
});
