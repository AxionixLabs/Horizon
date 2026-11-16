import assert from "node:assert/strict";
import { it } from "node:test";
import { fetchEndpoint, parseEndpoint } from "../../src/dingtalk-mcp/client.js";

const cookies = [{ name: "account", value: "private-cookie", domain: ".dingtalk.com", path: "/", expires: -1, secure: true }];
const payload = { success: true, result: { instanceId: 5217696, name: "钉钉 AI 表格", mcpStatus: "ENABLED", status: "ENABLED",
  expired: false, mcpURL: "https://mcp-gw.dingtalk.com/server/test?key=private", oauthMcpURL: "https://mcp-gw.dingtalk.com/other" } };
const reply = (data: unknown = payload) => Response.json(data);

it("uses only the selected instance and exact-domain cookies without following login redirects", async () => {
  let calls = 0;
  const request: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(String(url), "https://aihub.dingtalk.com/mcp/used/detail?instanceId=5217696");
    assert.equal(options!.redirect, "manual");
    assert.equal(new Headers(options!.headers).get("cookie"), "scoped=scope; account=private-cookie");
    return reply();
  };
  const endpoint = await fetchEndpoint("5217696", [...cookies,
    { ...cookies[0]!, name: "expired", expires: 1 }, { ...cookies[0]!, name: "other-path", path: "/other" },
    { ...cookies[0]!, name: "scoped", value: "scope", path: "/mcp/used" }], new AbortController().signal, request);
  assert.equal(endpoint.url, payload.result.mcpURL);
  assert.equal(endpoint.instanceId, "5217696");
  assert.ok(endpoint.checkedAt);
  assert.equal(calls, 1);
});

it("validates the instance, availability and gateway rather than trusting arbitrary URLs", () => {
  assert.equal(parseEndpoint(payload, "5217696").name, "钉钉 AI 表格");
  for (const patch of [{ instanceId: 123 }, { expired: true }, { mcpStatus: "DISABLED" }, { status: "DISABLED" },
    { mcpURL: "not a url" }, { mcpURL: "https://evil.example/server/x?key=secret" },
    { mcpURL: "https://user:password@mcp-gw.dingtalk.com/server/x?key=secret" },
    { mcpURL: "https://mcp-gw.dingtalk.com/server/x" }, { mcpURL: "https://mcp-gw.dingtalk.com/server/x?key=s#fragment" }]) {
    assert.throws(() => parseEndpoint({ ...payload, result: { ...payload.result, ...patch } }, "5217696"), /invalid_response/);
  }
  for (const value of [null, [], { success: false }, { success: true, result: null }]) assert.throws(() => parseEndpoint(value, "5217696"));
});

it("handles expiry, redirects, upstream failures and invalid JSON without exposing upstream data", async () => {
  for (const [status, code] of [[302, "login_required"], [401, "login_required"], [403, "login_required"], [500, "upstream_unavailable"]] as const) {
    let followed = 0;
    await assert.rejects(fetchEndpoint("5217696", cookies, AbortSignal.timeout(1_000), async () => {
      followed++; return new Response("private upstream detail", { status, headers: { Location: "https://foreign.example" } });
    }), { message: `DingTalk MCP ${code}` });
    assert.equal(followed, 1);
  }
  for (const response of [new Response("private HTML", { headers: { "content-type": "text/html" } }),
    new Response(null, { headers: { "content-type": "application/json" } }),
    new Response("private invalid JSON", { headers: { "content-type": "application/json" } }),
    new Response("x".repeat(4_000_001), { headers: { "content-type": "application/json" } })]) {
    await assert.rejects(fetchEndpoint("5217696", cookies, AbortSignal.timeout(1_000), async () => response), /DingTalk MCP (invalid_response|upstream_unavailable)/);
  }
  await assert.rejects(fetchEndpoint("5217696", cookies, AbortSignal.timeout(1_000), async () => { throw new Error("secret URL"); }), /upstream_unavailable/);
  await assert.rejects(fetchEndpoint("5217696", [{ ...cookies[0]!, expires: 1 }], AbortSignal.timeout(1_000), async () => { throw new Error("must not fetch"); }), /login_required/);
});
