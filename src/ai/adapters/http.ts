import type { AiConfig } from "../config.js";
import { AiError } from "../errors.js";
import type { AiTokenUsage } from "../types.js";

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiError("invalid_response");
  return value as Record<string, unknown>;
}

export function nonemptyText(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new AiError("invalid_response");
  return value;
}

export function tokenUsage(value: unknown, inputKey: string, outputKey: string): AiTokenUsage | undefined {
  if (value === undefined || value === null) return undefined;
  const usage = object(value);
  const count = (key: string): number => {
    const value = usage[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new AiError("invalid_response");
    return value;
  };
  return { inputTokens: count(inputKey), outputTokens: count(outputKey), totalTokens: count("total_tokens") };
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw new AiError("invalid_response");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4 * 1024 * 1024) throw new AiError("invalid_response");
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
    catch { throw new AiError("invalid_response"); }
  } finally { await reader.cancel().catch(() => undefined); }
}

export async function postJson(config: AiConfig, endpoint: string, body: Record<string, unknown>,
  signal: AbortSignal, request: typeof fetch): Promise<Record<string, unknown>> {
  try {
    signal.throwIfAborted();
    const response = await request(`${config.baseUrl}${endpoint}`, {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new AiError("upstream_error", response.status);
    }
    const data = object(await readJson(response));
    signal.throwIfAborted();
    if (data.error) throw new AiError("upstream_error");
    return data;
  } catch (error) {
    if (signal.aborted) throw new AiError("cancelled");
    if (error instanceof AiError) throw error;
    throw new AiError("upstream_error");
  }
}
