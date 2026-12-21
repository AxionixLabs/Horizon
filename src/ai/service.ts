import type { AiConfig } from "./config.js";
import type { AiProfile } from "./types.js";
import { AiError } from "./errors.js";
import { AI_API_STYLES, AI_IMAGE_MEDIA_TYPES, MAX_AI_IMAGE_BYTES, MAX_AI_IMAGES, type AiApiStyle,
  type AiGenerationRequest, type AiImageInput, type AiImageMediaType, type AiTextAdapter, type AiTextResult } from "./types.js";

function imageSignatureMatches(bytes: Buffer, mediaType: AiImageMediaType): boolean {
  return mediaType === "image/png"
    ? bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    : bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function images(value: unknown): AiImageInput[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > MAX_AI_IMAGES) throw new AiError("invalid_input");
  const maximumEncodedLength = Math.ceil(MAX_AI_IMAGE_BYTES / 3) * 4;
  let totalBytes = 0;
  return value.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new AiError("invalid_input");
    const input = item as Record<string, unknown>;
    if (Object.keys(input).some(key => !["mediaType", "contentBase64"].includes(key))
      || typeof input.mediaType !== "string"
      || !AI_IMAGE_MEDIA_TYPES.includes(input.mediaType as AiImageMediaType)
      || typeof input.contentBase64 !== "string" || !input.contentBase64
      || input.contentBase64.length > maximumEncodedLength || input.contentBase64.length % 4 !== 0) {
      throw new AiError("invalid_input");
    }
    const decoded = Buffer.from(input.contentBase64, "base64");
    totalBytes += decoded.length;
    if (!decoded.length || totalBytes > MAX_AI_IMAGE_BYTES || decoded.toString("base64") !== input.contentBase64
      || !imageSignatureMatches(decoded, input.mediaType as AiImageMediaType)) throw new AiError("invalid_input");
    return { mediaType: input.mediaType as AiImageMediaType, contentBase64: input.contentBase64 };
  });
}

export class AiService {
  private readonly adapters = new Map<AiApiStyle, AiTextAdapter>();
  private readonly pending = new Set<Promise<AiTextResult>>();
  private readonly shutdown = new AbortController();

  constructor(private readonly config: AiConfig, adapters: readonly AiTextAdapter[]) {
    for (const adapter of adapters) {
      if (this.adapters.has(adapter.apiStyle)) throw new Error("Duplicate AI adapter");
      this.adapters.set(adapter.apiStyle, adapter);
    }
    if (!this.adapters.has(config.apiStyle)) throw new Error("Default AI adapter is not registered");
  }

  status() {
    return {
      enabled: this.config.enabled, configured: Boolean(this.config.apiKey),
      acceptingRequests: this.config.enabled && Boolean(this.config.apiKey) && !this.shutdown.signal.aborted,
      provider: this.config.provider, model: this.config.model,
      defaultApiStyle: this.config.apiStyle, supportedApiStyles: [...this.adapters.keys()],
      activeRequests: this.pending.size, timeoutMs: this.config.timeoutMs,
      maxInputChars: this.config.maxInputChars, maxOutputTokens: this.config.maxOutputTokens,
      maxConcurrentRequests: this.config.maxConcurrentRequests,
    };
  }

  async generate(value: unknown, callerSignal?: AbortSignal, profile?: AiProfile): Promise<AiTextResult> {
    if (this.shutdown.signal.aborted) throw new AiError("stopped");
    if (!this.config.enabled || !(profile?.apiKey ?? this.config.apiKey)) throw new AiError("disabled");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiError("invalid_input");
    const input = value as Record<string, unknown>;
    if (Object.keys(input).some(key => !["input", "instructions", "apiStyle", "maxOutputTokens", "images"].includes(key))
      || typeof input.input !== "string" || !input.input.trim()
      || (input.instructions !== undefined && typeof input.instructions !== "string")) throw new AiError("invalid_input");
    const instructions = input.instructions as string | undefined;
    if (input.input.length + (instructions?.length ?? 0) > this.config.maxInputChars) throw new AiError("invalid_input");
    const apiStyle = profile?.apiStyle ?? (input.apiStyle === undefined ? this.config.apiStyle : input.apiStyle);
    if (!AI_API_STYLES.includes(apiStyle as AiApiStyle)) throw new AiError("invalid_input");
    const adapter = this.adapters.get(apiStyle as AiApiStyle);
    if (!adapter) throw new AiError("invalid_input");
    const maxOutputTokens = input.maxOutputTokens === undefined ? this.config.maxOutputTokens : input.maxOutputTokens;
    if (typeof maxOutputTokens !== "number" || !Number.isInteger(maxOutputTokens)
      || maxOutputTokens < 16 || maxOutputTokens > this.config.maxOutputTokens) throw new AiError("invalid_input");
    const imageInputs = images(input.images);
    if (callerSignal?.aborted) throw new AiError("cancelled");
    if (this.pending.size >= this.config.maxConcurrentRequests) throw new AiError("busy");
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), this.config.timeoutMs);
    const signal = AbortSignal.any([this.shutdown.signal, deadline.signal, ...(callerSignal ? [callerSignal] : [])]);
    const request: AiGenerationRequest = { input: input.input, instructions, maxOutputTokens,
      ...(profile ? { profile } : {}),
      ...(imageInputs ? { images: imageInputs } : {}) };
    // Capture even a synchronously throwing adapter; reserve its slot before invoking it.
    const pending = Promise.resolve().then(() => adapter.generate(request, signal));
    this.pending.add(pending);
    try {
      const result = await pending;
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (signal.aborted) throw new AiError(signal.reason === deadline.signal.reason && deadline.signal.aborted ? "timeout" : "cancelled");
      if (error instanceof AiError) throw error;
      throw new AiError("upstream_error");
    } finally {
      clearTimeout(timer);
      this.pending.delete(pending);
    }
  }

  async close(): Promise<void> {
    this.shutdown.abort();
    await Promise.allSettled(this.pending);
  }
}
