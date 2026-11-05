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

function providerErrorCode(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const nested = record.error && typeof record.error === "object" && !Array.isArray(record.error)
    ? record.error as Record<string, unknown> : undefined;
  const code = nested?.code ?? nested?.type ?? record.code ?? record.type;
  return typeof code === "string" ? code.trim().toLowerCase() : undefined;
}

function providerError(value: unknown, status?: number): AiError {
  const code = providerErrorCode(value);
  if (status === 402 || (code && ["arrearage", "prepaidbilloverdue", "postpaidbilloverdue", "budgetlimitexceeded",
    "commoditynotpurchased"].includes(code.replace(/[._-]/g, "")))) {
    return new AiError("billing_error", status);
  }
  if (code && ["insufficient_quota", "quota_exceeded"].includes(code)) return new AiError("quota_exceeded", status);
  if (status === 429 || (code && ["throttling.ratequota", "throttling.burstrate", "rate_limited",
    "limit_requests", "throttling.allocationquota"].includes(code))) return new AiError("rate_limited", status);
  if (status === 401 || code === "invalidapikey" || code === "invalid_api_key") {
    return new AiError("authentication_error", status);
  }
  if (status === 403 || code === "accessdenied" || code === "access_denied") {
    return new AiError("access_denied", status);
  }
  return new AiError("upstream_error", status);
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
    if (!response.ok) throw providerError(await readJson(response).catch(() => undefined), response.status);
    const data = object(await readJson(response));
    signal.throwIfAborted();
    if (data.error) throw providerError(data);
    return data;
  } catch (error) {
    if (signal.aborted) throw new AiError("cancelled");
    if (error instanceof AiError) throw error;
    throw new AiError("upstream_error");
  }
}
