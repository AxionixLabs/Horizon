import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChatCompletionsAdapter } from "../../src/ai/adapters/chat-completions.js";
import { ResponsesAdapter } from "../../src/ai/adapters/responses.js";
import { AiService } from "../../src/ai/service.js";
import type { AiTextAdapter } from "../../src/ai/types.js";
import { aiConfig, aiResponse, stalledAiFetch } from "../helpers/ai-fixture.js";

describe("AI service", () => {
  it("switches protocols per call without changing the default, including concurrent requests", async () => {
    const calls: string[] = [];
    const request: typeof fetch = async url => {
      const apiStyle = String(url).endsWith("/responses") ? "responses" : "chat-completions";
      calls.push(apiStyle);
      return Response.json(aiResponse(apiStyle));
    };
    const settings = { ...aiConfig, apiStyle: "chat-completions" as const };
    const service = new AiService(settings, [new ResponsesAdapter(settings, request), new ChatCompletionsAdapter(settings, request)]);
    const results = await Promise.all([service.generate({ input: "你好" }), service.generate({ input: "你好", apiStyle: "responses" })]);
    assert.deepEqual(calls, ["chat-completions", "responses"]);
    assert.deepEqual(results.map(result => result.apiStyle), calls);
    assert.deepEqual(results.map(result => result.text), ["连接成功", "连接成功"]);
    assert.equal(service.status().defaultApiStyle, "chat-completions");
    assert.equal(service.status().activeRequests, 0);
    assert.doesNotMatch(JSON.stringify(service.status()), /test-private-key|ai.example|你好/);
    await service.close();
  });

  it("does not call either provider when disabled, unconfigured or given invalid inputs", async () => {
    let calls = 0;
    const adapter: AiTextAdapter = { apiStyle: "responses", async generate() { calls++; throw new Error("unexpected request"); } };
    for (const config of [{ ...aiConfig, enabled: false }, { ...aiConfig, apiKey: "" }]) {
      const service = new AiService(config, [adapter]);
      await assert.rejects(service.generate({ input: "hello" }), { code: "disabled" });
      await service.close();
    }
    const service = new AiService({ ...aiConfig, maxInputChars: 10 }, [adapter]);
    for (const value of [undefined, null, [], "hello", {}, { input: " " }, { input: 1 },
      { input: "hello", instructions: null }, { input: "hello", instructions: "123456" },
      { input: "hello", apiStyle: "other" }, { input: "hello", apiStyle: null }, { input: "hello", apiStyle: "chat-completions" },
      { input: "hello", maxOutputTokens: 15 }, { input: "hello", maxOutputTokens: 2049 },
      { input: "hello", maxOutputTokens: "64" }, { input: "hello", maxOutputTokens: null },
      { input: "hello", tools: [] }, { input: "hello", baseUrl: "https://other.example" }]) {
      await assert.rejects(service.generate(value), { code: "invalid_input" });
    }
    assert.equal(calls, 0);
    await service.close();
    await assert.rejects(service.generate({ input: "hello" }), { code: "stopped" });
  });

  it("enforces one shared concurrency limit and releases slots after cancellation", async () => {
    const service = new AiService({ ...aiConfig, maxConcurrentRequests: 1 }, [new ResponsesAdapter(aiConfig, stalledAiFetch)]);
    const abort = new AbortController();
    const first = service.generate({ input: "hello" }, abort.signal);
    const firstResult = assert.rejects(first, { code: "cancelled" });
    assert.equal(service.status().activeRequests, 1);
    await assert.rejects(service.generate({ input: "hello" }), { code: "busy" });
    abort.abort(new Error("private caller reason"));
    await firstResult;
    assert.equal(service.status().activeRequests, 0);
    await assert.rejects(service.generate({ input: "hello" }, abort.signal), { code: "cancelled" });
    const second = service.generate({ input: "hello" });
    const secondResult = assert.rejects(second, { code: "cancelled" });
    await service.close();
    await secondResult;
    assert.equal(service.status().acceptingRequests, false);
    assert.equal(service.status().activeRequests, 0);
    await service.close();
  });

  it("times out a stalled provider without exposing errors or failing over to the other protocol", async () => {
    let chatCalls = 0;
    const service = new AiService({ ...aiConfig, timeoutMs: 10 }, [new ResponsesAdapter(aiConfig, stalledAiFetch),
      { apiStyle: "chat-completions", async generate() { chatCalls++; throw new Error("test-private-key"); } }]);
    await assert.rejects(service.generate({ input: "hello" }), { code: "timeout", message: "AI request timed out" });
    assert.equal(chatCalls, 0);
    assert.equal(service.status().activeRequests, 0);
    await service.close();
  });

  it("bounds requested output and handles synchronous adapter failures", async () => {
    const adapter: AiTextAdapter = { apiStyle: "responses", generate(input) {
      assert.equal(input.maxOutputTokens, 64);
      assert.equal(input.instructions, "short");
      throw new Error("test-private-key");
    } };
    const service = new AiService(aiConfig, [adapter]);
    await assert.rejects(service.generate({ input: "hello", instructions: "short", maxOutputTokens: 64 }),
      { code: "upstream_error", message: "AI provider request failed" });
    assert.equal(service.status().activeRequests, 0);
    await service.close();
    assert.throws(() => new AiService(aiConfig, []), /Default AI adapter/);
    assert.throws(() => new AiService(aiConfig, [adapter, adapter]), /Duplicate AI adapter/);
  });
});
