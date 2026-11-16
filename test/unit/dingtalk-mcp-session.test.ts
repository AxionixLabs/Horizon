import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { it } from "node:test";
import { loadDingTalkMcpSessionConfig, loadDingTalkMcpStandaloneConfig } from "../../src/dingtalk-mcp/config.js";
import { EncryptedSessionStore, validateCookies } from "../../src/dingtalk-mcp/session.js";

const env = { DINGTALK_MCP_SESSION_ENABLED: "true", DINGTALK_MCP_SESSION_KEY: Buffer.alloc(32, 7).toString("base64") };
const cookies = [{ name: "account", value: "private-cookie", domain: ".dingtalk.com", path: "/", expires: -1, secure: true }];

it("requires an explicit switch and an independent encryption key", () => {
  assert.equal(loadDingTalkMcpSessionConfig({}), undefined);
  const config = loadDingTalkMcpSessionConfig(env)!;
  assert.equal(config.instanceId, "5217696");
  assert.equal(config.directory, resolve(".artifacts/dingtalk-mcp"));
  const custom = loadDingTalkMcpSessionConfig({ ...env, DINGTALK_MCP_INSTANCE_ID: "123",
    DINGTALK_MCP_BROWSER_PATH: "C:/Chrome/chrome.exe", DINGTALK_MCP_SESSION_DIR: ".artifacts/custom" })!;
  assert.equal(custom.browserPath, "C:/Chrome/chrome.exe");
  assert.equal(custom.instanceId, "123");
  for (const patch of [{ DINGTALK_MCP_SESSION_ENABLED: "yes" }, { DINGTALK_MCP_SESSION_KEY: "" },
    { DINGTALK_MCP_SESSION_KEY: "!".repeat(44) }, { DINGTALK_MCP_INSTANCE_ID: "1&other=2" }]) {
    assert.throws(() => loadDingTalkMcpSessionConfig({ ...env, ...patch }));
  }
});

it("starts independently of unrelated business configuration but always requires an administrator token", () => {
  const input = { ...env, ADMIN_API_TOKEN: "t".repeat(32), ZENTAO_BUGS_NOTIFY_WEBHOOK_URL: "unrelated" };
  assert.equal(loadDingTalkMcpStandaloneConfig(input).port, 8001);
  assert.equal(loadDingTalkMcpStandaloneConfig({ ...input, DINGTALK_MCP_HOST: "0.0.0.0", DINGTALK_MCP_PORT: "8123" }).host, "0.0.0.0");
  for (const patch of [{ DINGTALK_MCP_SESSION_ENABLED: "false" }, { ADMIN_API_TOKEN: "short" },
    { ADMIN_API_TOKEN: "t".repeat(32) + "\nx" }, { DINGTALK_MCP_PORT: "invalid" }, { DINGTALK_MCP_PORT: "65536" }, { DINGTALK_MCP_PORT: "0" }]) {
    assert.throws(() => loadDingTalkMcpStandaloneConfig({ ...input, ...patch }));
  }
});

it("encrypts sessions atomically, survives restarts and rejects corruption or a different key", async () => {
  const directory = await mkdtemp(resolve(".artifacts/dingtalk-session-test-"));
  const config = { ...loadDingTalkMcpSessionConfig(env)!, directory };
  const store = new EncryptedSessionStore(config);
  try {
    await assert.rejects(store.read(), /login_required/);
    await store.write(cookies);
    assert.deepEqual(await new EncryptedSessionStore(config).read(), cookies);
    const path = join(directory, "session-5217696.enc");
    assert.doesNotMatch(await readFile(path, "utf8"), /private-cookie|account|dingtalk/);
    await assert.rejects(new EncryptedSessionStore({ ...config, encryptionKey: Buffer.alloc(32) }).read(), /session_unavailable/);
    await store.write([{ ...cookies[0]!, value: "new-cookie" }]);
    assert.equal((await store.read())[0]!.value, "new-cookie");
    assert.deepEqual(await readdir(directory), ["session-5217696.enc"]);
    const encrypted = await readFile(path);
    await writeFile(join(directory, "session-123.enc"), encrypted);
    await assert.rejects(new EncryptedSessionStore({ ...config, instanceId: "123" }).read(), /session_unavailable/);
    await writeFile(path, "invalid");
    await assert.rejects(store.read(), /session_unavailable/);
    const invalidDirectory = new EncryptedSessionStore({ ...config, directory: path });
    await assert.rejects(invalidDirectory.write(cookies), /session_unavailable/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("rejects foreign cookies and header injection before sending anything", () => {
  for (const input of [null, [], [null], [{ ...cookies[0], domain: ".example.com" }], [{ ...cookies[0], name: "bad\r\nname" }],
    [{ ...cookies[0], value: "a; injected=b" }], [{ ...cookies[0], path: "bad" }], [{ ...cookies[0], expires: "-1" }],
    [{ ...cookies[0], secure: "yes" }]]) assert.throws(() => validateCookies(input));
});
