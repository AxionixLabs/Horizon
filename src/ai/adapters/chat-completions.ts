import type { AiConfig } from "../config.js";
import { AiError } from "../errors.js";
import type { AiGenerationRequest, AiTextAdapter, AiTextResult } from "../types.js";
import { nonemptyText, object, postJson, tokenUsage } from "./http.js";

export class ChatCompletionsAdapter implements AiTextAdapter {
  readonly apiStyle = "chat-completions";

  constructor(private readonly config: AiConfig, private readonly request: typeof fetch = fetch) {}

  async generate(input: AiGenerationRequest, signal: AbortSignal): Promise<AiTextResult> {
    const userContent = input.images?.length ? [
      { type: "text", text: input.input },
      ...input.images.map(image => ({ type: "image_url",
        image_url: { url: `data:${image.mediaType};base64,${image.contentBase64}` } })),
    ] : input.input;
    const config = input.profile ? { ...this.config, ...input.profile, reasoningEffort: input.profile.reasoningEffort } : this.config;
    return postJson(config, "/chat/completions", {
      model: config.model,
      messages: [
        ...(input.instructions ? [{ role: "system", content: input.instructions }] : []),
        { role: "user", content: userContent },
      ],
      stream: false, store: false, max_completion_tokens: input.maxOutputTokens,
      ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}),
    }, signal, this.request, data => this.parse(data));
  }

  private parse(data: Record<string, unknown>): AiTextResult {
    if (!Array.isArray(data.choices) || data.choices.length !== 1) throw new AiError("invalid_response");
    const choice = object(data.choices[0]);
    const message = object(choice.message);
    if (message.refusal || choice.finish_reason === "content_filter") throw new AiError("refused");
    if (message.tool_calls !== undefined && message.tool_calls !== null && !Array.isArray(message.tool_calls)) {
      throw new AiError("invalid_response");
    }
    if ((Array.isArray(message.tool_calls) && message.tool_calls.length > 0) || message.function_call
      || ["tool_calls", "function_call"].includes(String(choice.finish_reason))) {
      throw new AiError("unsupported_output");
    }
    if (choice.finish_reason !== "stop") throw new AiError("incomplete_response");
    if (message.role !== "assistant") throw new AiError("invalid_response");
    return { id: nonemptyText(data.id), model: nonemptyText(data.model), apiStyle: this.apiStyle,
      text: nonemptyText(message.content), usage: tokenUsage(data.usage, "prompt_tokens", "completion_tokens") };
  }
}
