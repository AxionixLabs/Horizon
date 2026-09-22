import { loadAiConfig, type AiConfig } from "../../src/ai/config.js";
import type { AiApiStyle } from "../../src/ai/types.js";

export const aiConfig: AiConfig = loadAiConfig({
  AI_ENABLED: "true", AI_API_KEY: "test-private-key", AI_BASE_URL: "https://ai.example/v1",
  AI_MODEL: "qwen3.8-max", AI_REASONING_EFFORT: "none",
});

export function aiResponse(apiStyle: AiApiStyle): Record<string, unknown> {
  return apiStyle === "responses" ? {
    id: "response-1", model: "qwen3.8-max", status: "completed",
    output: [
      { type: "reasoning", summary: [{ type: "summary_text", text: "private reasoning" }] },
      { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "连接成功" }] },
    ], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
  } : {
    id: "chat-1", model: "qwen3.8-max",
    choices: [{ finish_reason: "stop", message: { role: "assistant", content: "连接成功", reasoning_content: "private reasoning" } }],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  };
}

export const stalledAiFetch: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
  const signal = init!.signal!;
  if (signal.aborted) reject(new Error("test-private-key"));
  else signal.addEventListener("abort", () => reject(new Error("test-private-key")), { once: true });
});
