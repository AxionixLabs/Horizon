import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { describe, it } from "node:test";
import { createDefaultRelayApplication, createRelayApplication } from "../../src/application.js";
import { ResponsesAdapter } from "../../src/ai/adapters/responses.js";
import { createAiModule } from "../../src/ai/module.js";
import type { AiTextResult } from "../../src/ai/types.js";
import type { Config } from "../../src/config.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { aiConfig, aiResponse, stalledAiFetch } from "../helpers/ai-fixture.js";

const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "test-token", dingTalkSecret: "test-secret", timeoutMs: 1000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost:6379", attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" },
};

describe("AI module integration", () => {
  it("starts disabled without network requests and exposes only a local status HTTP endpoint", async t => {
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => { calls++; throw new Error("unexpected outbound request"); });
    const app = createDefaultRelayApplication(config);
    await app.initialize();
    const server = createRelayServer(config, app);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      assert(address && typeof address === "object");
      const status = await new Promise<Record<string, unknown>>((resolve, reject) => {
        get(`http://127.0.0.1:${address.port}/api/v1/ai/status`, response => {
          assert.equal(response.statusCode, 200);
          let data = "";
          response.setEncoding("utf8");
          response.on("data", chunk => { data += chunk; });
          response.on("end", () => resolve(JSON.parse(data)));
          response.on("error", reject);
        }).on("error", reject);
      });
      assert.equal(status.enabled, false);
      assert.equal(status.configured, false);
      assert.equal(status.acceptingRequests, false);
      assert.deepEqual(status.supportedApiStyles, ["responses", "chat-completions"]);
      assert.equal(app.http.resolve("POST", "/api/v1/ai/generate"), undefined);
      assert.equal(app.capabilities.list().find(item => item.name === "ai.text.generate")?.access, "action");
      await assert.rejects(app.capabilities.invoke("ai.text.generate", { input: "hello" }), { code: "disabled" });
      assert.equal(calls, 0);
    } finally {
      server.close();
      await once(server, "close");
      await app.dispose();
    }
    assert.equal(app.http.resolve("GET", "/api/v1/ai/status"), undefined);
    await assert.rejects(app.capabilities.invoke("ai.status", {}), /not registered/);
  });

  it("uses both real adapters through one capability without emitting notifications or exposing secrets", async t => {
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
      assert.match(String(url), /^https:\/\/ai\.example\/v1\//);
      const apiStyle = String(url).endsWith("/responses") ? "responses" : "chat-completions";
      calls.push(apiStyle);
      return Response.json(aiResponse(apiStyle));
    });
    const app = createDefaultRelayApplication({ ...config, ai: aiConfig });
    let events = 0;
    app.events.subscribe("*", () => { events++; });
    await app.initialize();
    try {
      assert.equal(calls.length, 0);
      const status = await app.capabilities.invoke("ai.status", {});
      assert.doesNotMatch(JSON.stringify(status), /test-private-key|ai.example/);
      for (const apiStyle of [undefined, "chat-completions", "responses"]) {
        const result = await app.capabilities.invoke("ai.text.generate", { input: "你好", apiStyle }) as AiTextResult;
        assert.equal(result.apiStyle, apiStyle ?? "responses");
        assert.equal(result.text, "连接成功");
      }
      assert.deepEqual(calls, ["responses", "chat-completions", "responses"]);
      assert.equal(events, 0);
      assert.deepEqual(await app.capabilities.invoke("notifications.metrics", {}), { total: 0, queued: 0, processing: 0, sent: 0, failed: 0, cancelled: 0, pending: 0, skipped: 0, expired: 0, duplicates: 0 });
    } finally { await app.dispose(); }
  });

  it("unregisters entry points and cancels in-flight generation during disposal", async () => {
    const app = createRelayApplication([createAiModule({ ai: aiConfig }, [new ResponsesAdapter(aiConfig, stalledAiFetch)])]);
    const pending = assert.rejects(app.capabilities.invoke("ai.text.generate", { input: "hello" }), { code: "cancelled" });
    await app.dispose();
    await pending;
    assert.equal(app.http.resolve("GET", "/api/v1/ai/status"), undefined);
    await assert.rejects(app.capabilities.invoke("ai.text.generate", { input: "hello" }), /not registered/);
  });
});
