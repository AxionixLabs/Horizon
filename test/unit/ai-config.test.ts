import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadAiConfig } from "../../src/ai/config.js";

describe("AI configuration", () => {
  it("defaults to disabled and accepts credentials without enabling generation", () => {
    assert.equal(loadAiConfig({}).enabled, false);
    assert.equal(loadAiConfig({ AI_API_KEY: " private-key " }).apiKey, "private-key");
    assert.equal(loadAiConfig({ AI_API_KEY: "private-key" }).enabled, false);
    assert.equal(loadAiConfig({}).reasoningEffort, undefined);
    assert.equal(loadAiConfig({}).timeoutMs, 180_000);
  });

  it("selects either default protocol without changing the connection settings", () => {
    for (const apiStyle of ["responses", "chat-completions"]) {
      const settings = loadAiConfig({ AI_ENABLED: "true", AI_API_KEY: "private-key", AI_API_STYLE: apiStyle,
        AI_BASE_URL: "https://ai.example/v1///", AI_MODEL: "vendor/model-1", AI_REASONING_EFFORT: "low",
        AI_TIMEOUT_MS: " 45000 ", AI_MAX_OUTPUT_TOKENS: "64", AI_MAX_INPUT_CHARS: "100", AI_MAX_CONCURRENT_REQUESTS: "3" });
      assert.equal(settings.apiStyle, apiStyle);
      assert.equal(settings.enabled, true);
      assert.equal(settings.baseUrl, "https://ai.example/v1");
      assert.equal(settings.reasoningEffort, "low");
      assert.equal(settings.timeoutMs, 45000);
      assert.equal(settings.maxOutputTokens, 64);
      assert.equal(settings.maxInputChars, 100);
      assert.equal(settings.maxConcurrentRequests, 3);
    }
  });

  it("rejects unsafe or invalid settings without echoing credentials", () => {
    const invalid: NodeJS.ProcessEnv[] = [
      { AI_ENABLED: "yes" }, { AI_ENABLED: "true" }, { AI_PROVIDER: "unknown" }, { AI_API_STYLE: "unknown" },
      { AI_BASE_URL: "private-key" }, { AI_BASE_URL: "http://ai.example/v1" },
      { AI_BASE_URL: "https://user:private-key@ai.example/v1" }, { AI_BASE_URL: "https://ai.example/v1?key=private-key" },
      { AI_BASE_URL: "https://ai.example/v1#private-key" }, { AI_BASE_URL: "https://ai.example/v1/responses" },
      { AI_BASE_URL: "https://ai.example/v1/chat/completions/" }, { AI_API_KEY: "one\nprivate-key" },
      { AI_MODEL: "private-key bad model" }, { AI_REASONING_EFFORT: "private-key" },
      { AI_TIMEOUT_MS: "2x" }, { AI_TIMEOUT_MS: "0" }, { AI_TIMEOUT_MS: "300001" },
      { AI_MAX_OUTPUT_TOKENS: "15" }, { AI_MAX_OUTPUT_TOKENS: "32769" },
      { AI_MAX_INPUT_CHARS: "1.2" }, { AI_MAX_CONCURRENT_REQUESTS: "33" },
    ];
    for (const env of invalid) assert.throws(() => loadAiConfig(env), error => {
      assert(error instanceof Error);
      assert.doesNotMatch(error.message, /private-key/);
      return true;
    });
  });
});
