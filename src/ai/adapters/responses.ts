import type { AiConfig } from "../config.js";
import { AiError } from "../errors.js";
import type { AiGenerationRequest, AiTextAdapter, AiTextResult } from "../types.js";
import { nonemptyText, object, postJson, tokenUsage } from "./http.js";

export class ResponsesAdapter implements AiTextAdapter {
  readonly apiStyle = "responses";

  constructor(private readonly config: AiConfig, private readonly request: typeof fetch = fetch) {}

  async generate(input: AiGenerationRequest, signal: AbortSignal): Promise<AiTextResult> {
    const userInput = input.images?.length ? [{ role: "user", content: [
      { type: "input_text", text: input.input },
      ...input.images.map(image => ({ type: "input_image",
        image_url: `data:${image.mediaType};base64,${image.contentBase64}` })),
    ] }] : input.input;
    const config = input.profile ? { ...this.config, ...input.profile, reasoningEffort: input.profile.reasoningEffort } : this.config;
    return postJson(config, "/responses", {
      model: config.model, input: userInput,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      stream: false, store: false, max_output_tokens: input.maxOutputTokens,
      ...(config.reasoningEffort ? { reasoning: { effort: config.reasoningEffort } } : {}),
    }, signal, this.request, data => this.parse(data));
  }

  private parse(data: Record<string, unknown>): AiTextResult {
    if (data.status !== "completed") throw new AiError("incomplete_response");
    if (!Array.isArray(data.output)) throw new AiError("invalid_response");
    const texts: string[] = [];
    for (const value of data.output) {
      const item = object(value);
      if (item.type === "reasoning") continue;
      if (item.type !== "message") throw new AiError("unsupported_output");
      if (item.role !== "assistant" || item.status !== "completed" || !Array.isArray(item.content)) {
        throw new AiError("invalid_response");
      }
      for (const value of item.content) {
        const part = object(value);
        if (part.type === "refusal") throw new AiError("refused");
        if (part.type !== "output_text") throw new AiError("unsupported_output");
        if (typeof part.text !== "string") throw new AiError("invalid_response");
        texts.push(part.text);
      }
    }
    return { id: nonemptyText(data.id), model: nonemptyText(data.model), apiStyle: this.apiStyle,
      text: nonemptyText(texts.join("")), usage: tokenUsage(data.usage, "input_tokens", "output_tokens") };
  }
}
