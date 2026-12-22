import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChatCompletionsAdapter } from "../../src/ai/adapters/chat-completions.js";
import { ResponsesAdapter } from "../../src/ai/adapters/responses.js";
import { AiError } from "../../src/ai/errors.js";
import { aiConfig, aiResponse } from "../helpers/ai-fixture.js";

const request = { input: "你好", instructions: "简短回答", maxOutputTokens: 64 };
const signal = () => new AbortController().signal;

describe("AI protocol adapters", () => {
  it("keeps safe upstream diagnostics without arbitrary header, body or network text", async () => {
    const id = "req_0123456789abcdef0123456789abcdef";
    const adapter = new ChatCompletionsAdapter(aiConfig, async () => Response.json(
      { error: { code: "invalid_image", message: "private body" } }, { status: 400, headers: { "x-request-id": id } }));
    await assert.rejects(adapter.generate(request, signal()), (error: unknown) => {
      assert.ok(error instanceof AiError);
      assert.equal(error.httpStatus, 400);
      assert.deepEqual(error.diagnostics, { requestId: id, providerCode: "invalid_image" });
      assert.doesNotMatch(JSON.stringify(error), /private/);
      return true;
    });
    const unsafe = new ResponsesAdapter(aiConfig, async () => Response.json(
      { error: { code: "private-text" } }, { headers: { "request-id": "private-header" } }));
    await assert.rejects(unsafe.generate(request, signal()), { httpStatus: 200, diagnostics: {} });
    const disconnected = new ResponsesAdapter(aiConfig, async () => {
      throw new TypeError("private", { cause: { code: "ECONNRESET", address: "private" } });
    });
    await assert.rejects(disconnected.generate(request, signal()), { diagnostics: { networkCode: "ECONNRESET" } });
    const unknown = new ResponsesAdapter(aiConfig, async () => { throw new Error("private details"); });
    await assert.rejects(unknown.generate(request, signal()), { diagnostics: { networkCode: "NO_RESPONSE" } });
  });

  for (const Adapter of [ResponsesAdapter, ChatCompletionsAdapter]) {
    const apiStyle = new Adapter(aiConfig).apiStyle;

    it(`maps requests and normalizes text/usage for ${apiStyle}`, async () => {
      const adapter = new Adapter(aiConfig, async (url, init) => {
        assert.equal(url, `${aiConfig.baseUrl}/${apiStyle === "responses" ? "responses" : "chat/completions"}`);
        assert.equal(init?.method, "POST");
        assert.equal(init?.redirect, "error");
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-private-key");
        assert(init?.signal);
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(body, apiStyle === "responses" ? {
          model: "qwen3.8-max", input: "你好", instructions: "简短回答", stream: false, store: false,
          max_output_tokens: 64, reasoning: { effort: "none" },
        } : { model: "qwen3.8-max", messages: [{ role: "system", content: "简短回答" }, { role: "user", content: "你好" }],
          stream: false, store: false, max_completion_tokens: 64, reasoning_effort: "none" });
        return Response.json(aiResponse(apiStyle));
      });
      const result = await adapter.generate(request, signal());
      assert.deepEqual(result, { id: apiStyle === "responses" ? "response-1" : "chat-1", model: "qwen3.8-max", apiStyle,
        text: "连接成功", usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } });
      assert.doesNotMatch(JSON.stringify(result), /private reasoning|test-private-key/);
    });

    it(`allows optional instructions, reasoning and absent usage for ${apiStyle}`, async () => {
      const adapter = new Adapter({ ...aiConfig, reasoningEffort: undefined }, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.reasoning, undefined);
        assert.equal(body.reasoning_effort, undefined);
        assert.equal(body.instructions, undefined);
        if (apiStyle === "chat-completions") assert.deepEqual(body.messages, [{ role: "user", content: "你好" }]);
        return Response.json({ ...aiResponse(apiStyle), usage: null });
      });
      assert.equal((await adapter.generate({ input: "你好", maxOutputTokens: 64 }, signal())).usage, undefined);
    });

    it(`maps image inputs for ${apiStyle}`, async () => {
      const contentBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
      const adapter = new Adapter(aiConfig, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (apiStyle === "responses") {
          assert.deepEqual(body.input, [{ role: "user", content: [
            { type: "input_text", text: "检查参考图" },
            { type: "input_image", image_url: `data:image/png;base64,${contentBase64}` },
          ] }]);
        } else {
          assert.deepEqual(body.messages.at(-1), { role: "user", content: [
            { type: "text", text: "检查参考图" },
            { type: "image_url", image_url: { url: `data:image/png;base64,${contentBase64}` } },
          ] });
        }
        return Response.json(aiResponse(apiStyle));
      });
      assert.equal((await adapter.generate({ input: "检查参考图", maxOutputTokens: 64,
        images: [{ mediaType: "image/png", contentBase64 }] }, signal())).text, "连接成功");
    });

    it(`does not retry or expose HTTP/network error details for ${apiStyle}`, async () => {
      for (const [status, code] of [[401, "authentication_error"], [403, "access_denied"],
        [429, "rate_limited"], [500, "upstream_error"], [302, "upstream_error"]] as const) {
        let calls = 0;
        const adapter = new Adapter(aiConfig, async () => {
          calls++;
          return new Response("private-key request body", { status, headers: { location: "https://other.example" } });
        });
        await assert.rejects(adapter.generate(request, signal()), error => {
          assert(error instanceof AiError);
          assert.equal(error.code, code);
          assert.equal(error.httpStatus, status);
          assert.doesNotMatch(error.message, /private-key|other.example/);
          return true;
        });
        assert.equal(calls, 1);
      }
      const broken = new Adapter(aiConfig, async () => { throw new Error("private-key at https://ai.example"); });
      await assert.rejects(broken.generate(request, signal()), { code: "upstream_error", message: "AI provider request failed" });
      const aborted = new AbortController();
      aborted.abort(new Error("private-key"));
      await assert.rejects(broken.generate(request, aborted.signal), { code: "cancelled" });
    });

    it(`classifies safe provider error codes without exposing provider details for ${apiStyle}`, async () => {
      const cases = [
        [{ error: { code: "Arrearage", message: "private account detail" } }, 403, "billing_error"],
        [{ error: { type: "BudgetLimitExceeded", message: "private budget" } }, 403, "billing_error"],
        [{ code: "insufficient_quota", message: "private quota" }, 429, "quota_exceeded"],
        [{ error: { code: "Throttling.RateQuota", message: "private traffic" } }, 429, "rate_limited"],
      ] as const;
      for (const [payload, status, code] of cases) {
        const adapter = new Adapter(aiConfig, async () => Response.json(payload, { status }));
        await assert.rejects(adapter.generate(request, signal()), error => {
          assert(error instanceof AiError);
          assert.equal(error.code, code);
          assert.doesNotMatch(error.message, /private/);
          return true;
        });
      }
    });

    it(`rejects malformed, oversized and failed successful-HTTP replies for ${apiStyle}`, async () => {
      const invalid = [null, [], {}, { ...aiResponse(apiStyle), id: "" }, { ...aiResponse(apiStyle), model: 4 },
        { ...aiResponse(apiStyle), usage: [] }, { ...aiResponse(apiStyle), usage: { total_tokens: -1 } }];
      for (const payload of invalid) {
        await assert.rejects(new Adapter(aiConfig, async () => Response.json(payload)).generate(request, signal()), AiError);
      }
      for (const response of [new Response("private-key invalid JSON"), new Response(null), new Response("x".repeat(4 * 1024 * 1024 + 1))]) {
        await assert.rejects(new Adapter(aiConfig, async () => response).generate(request, signal()), { code: "invalid_response" });
      }
      await assert.rejects(new Adapter(aiConfig, async () => Response.json({ error: { message: "private-key" } })).generate(request, signal()),
        { code: "upstream_error" });
    });
  }

  it("rejects partial Responses text, refusals and unexpected tools instead of returning a successful answer", async () => {
    const message = (content: unknown) => ({ type: "message", role: "assistant", status: "completed", content });
    const failures = [
      [{ status: "incomplete" }, "incomplete_response"], [{ output: null }, "invalid_response"],
      [{ output: [null] }, "invalid_response"], [{ output: [] }, "invalid_response"],
      [{ output: [message([{ type: "refusal", refusal: "private-key" }])] }, "refused"],
      [{ output: [message([{ type: "audio" }])] }, "unsupported_output"],
      [{ output: [message([{ type: "output_text", text: 42 }])] }, "invalid_response"],
      [{ output: [{ ...message([]), role: "user" }] }, "invalid_response"],
      [{ output: [{ ...message([]), status: "in_progress" }] }, "invalid_response"],
      [{ output: [message(null)] }, "invalid_response"],
      [{ output: [message([{ type: "output_text", text: "partial" }]), { type: "function_call", name: "send_message" }] }, "unsupported_output"],
    ] as const;
    for (const [override, code] of failures) await assert.rejects(new ResponsesAdapter(aiConfig,
      async () => Response.json({ ...aiResponse("responses"), ...override })).generate(request, signal()), { code });
  });

  it("rejects truncated Chat Completions text, refusals and tool calls", async () => {
    const failures = [
      [{ finish_reason: "length", message: { role: "assistant", content: "partial" } }, "incomplete_response"],
      [{ finish_reason: "content_filter", message: {} }, "refused"],
      [{ finish_reason: "stop", message: { refusal: "private-key" } }, "refused"],
      [{ finish_reason: "tool_calls", message: {} }, "unsupported_output"],
      [{ finish_reason: "function_call", message: {} }, "unsupported_output"],
      [{ finish_reason: "stop", message: { tool_calls: [{ name: "send_message" }] } }, "unsupported_output"],
      [{ finish_reason: "stop", message: { tool_calls: {} } }, "invalid_response"],
      [{ finish_reason: "stop", message: { function_call: { name: "send_message" } } }, "unsupported_output"],
      [{ finish_reason: "stop", message: { role: "user", content: "wrong role" } }, "invalid_response"],
      [{ finish_reason: "stop", message: { role: "assistant", content: null } }, "invalid_response"],
      [{ message: null }, "invalid_response"],
    ] as const;
    for (const [choice, code] of failures) await assert.rejects(new ChatCompletionsAdapter(aiConfig,
      async () => Response.json({ ...aiResponse("chat-completions"), choices: [choice] })).generate(request, signal()), { code });
    for (const choices of [null, [], [{}, {}]]) await assert.rejects(new ChatCompletionsAdapter(aiConfig,
      async () => Response.json({ ...aiResponse("chat-completions"), choices })).generate(request, signal()), { code: "invalid_response" });
  });

  it("accepts an empty tool list on an otherwise complete text response", async () => {
    for (const tool_calls of [[], null]) {
      const adapter = new ChatCompletionsAdapter(aiConfig, async () => Response.json({ ...aiResponse("chat-completions"),
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: "OK", tool_calls } }] }));
      assert.equal((await adapter.generate(request, signal())).text, "OK");
    }
  });
});
