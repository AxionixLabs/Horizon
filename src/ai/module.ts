import type { Config } from "../config.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { ChatCompletionsAdapter } from "./adapters/chat-completions.js";
import { ResponsesAdapter } from "./adapters/responses.js";
import { loadAiConfig } from "./config.js";
import { AiService } from "./service.js";
import { AI_API_STYLES, AI_IMAGE_MEDIA_TYPES, MAX_AI_IMAGE_BYTES, MAX_AI_IMAGES, type AiTextAdapter } from "./types.js";

export function createAiModule(config: Pick<Config, "ai">, adapters?: readonly AiTextAdapter[]): RelayModule & { service: AiService } {
  const settings = config.ai ?? loadAiConfig({});
  const service = new AiService(settings, adapters ?? [new ResponsesAdapter(settings), new ChatCompletionsAdapter(settings)]);
  return {
    service,
    name: "ai",
    register({ capabilities, http }) {
      const cleanup = [
        capabilities.register({ name: "ai.status", description: "Read AI configuration and activity without contacting the provider.",
          access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => service.status() }),
        capabilities.register({ name: "ai.text.generate", description: "Generate text using the default or explicitly selected AI protocol. May incur provider charges.",
          access: "action", inputSchema: { type: "object", additionalProperties: false, required: ["input"], properties: {
            input: { type: "string", minLength: 1, maxLength: settings.maxInputChars },
            instructions: { type: "string", maxLength: settings.maxInputChars },
            apiStyle: { type: "string", enum: [...AI_API_STYLES] },
            maxOutputTokens: { type: "integer", minimum: 16, maximum: settings.maxOutputTokens },
            images: { type: "array", minItems: 1, maxItems: MAX_AI_IMAGES, items: { type: "object",
              properties: {
                mediaType: { type: "string", enum: [...AI_IMAGE_MEDIA_TYPES] },
                contentBase64: { type: "string", minLength: 1, maxLength: Math.ceil(MAX_AI_IMAGE_BYTES / 3) * 4 },
              }, required: ["mediaType", "contentBase64"], additionalProperties: false } },
          } }, execute: (input, context) => service.generate(input, context?.signal) }),
        http.register({ id: "ai.status", method: "GET", match: exactPath("/api/v1/ai/status"),
          handle: () => ({ status: 200, body: service.status() }) }),
      ];
      return async () => {
        cleanup.forEach(unregister => unregister());
        await service.close();
      };
    },
  };
}
