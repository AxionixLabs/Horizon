import type { AiConfig } from "./config.js";
import { AiError } from "./errors.js";
import { AI_API_STYLES, type AiApiStyle, type AiGenerationRequest, type AiTextAdapter, type AiTextResult } from "./types.js";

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

  async generate(value: unknown, callerSignal?: AbortSignal): Promise<AiTextResult> {
    if (this.shutdown.signal.aborted) throw new AiError("stopped");
    if (!this.config.enabled || !this.config.apiKey) throw new AiError("disabled");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiError("invalid_input");
    const input = value as Record<string, unknown>;
    if (Object.keys(input).some(key => !["input", "instructions", "apiStyle", "maxOutputTokens"].includes(key))
      || typeof input.input !== "string" || !input.input.trim()
      || (input.instructions !== undefined && typeof input.instructions !== "string")) throw new AiError("invalid_input");
    const instructions = input.instructions as string | undefined;
    if (input.input.length + (instructions?.length ?? 0) > this.config.maxInputChars) throw new AiError("invalid_input");
    const apiStyle = input.apiStyle === undefined ? this.config.apiStyle : input.apiStyle;
    if (!AI_API_STYLES.includes(apiStyle as AiApiStyle)) throw new AiError("invalid_input");
    const adapter = this.adapters.get(apiStyle as AiApiStyle);
    if (!adapter) throw new AiError("invalid_input");
    const maxOutputTokens = input.maxOutputTokens === undefined ? this.config.maxOutputTokens : input.maxOutputTokens;
    if (typeof maxOutputTokens !== "number" || !Number.isInteger(maxOutputTokens)
      || maxOutputTokens < 16 || maxOutputTokens > this.config.maxOutputTokens) throw new AiError("invalid_input");
    if (callerSignal?.aborted) throw new AiError("cancelled");
    if (this.pending.size >= this.config.maxConcurrentRequests) throw new AiError("busy");
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), this.config.timeoutMs);
    const signal = AbortSignal.any([this.shutdown.signal, deadline.signal, ...(callerSignal ? [callerSignal] : [])]);
    const request: AiGenerationRequest = { input: input.input, instructions, maxOutputTokens };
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
