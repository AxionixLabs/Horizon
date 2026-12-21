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

const providerCodes = new Set([
  "invalid_request_error", "invalid_parameter", "invalid_image", "invalid_image_url", "invalid_image_format",
  "image_too_large", "context_length_exceeded", "model_not_found", "unsupported_parameter", "content_filter",
  "data_inspection_failed", "server_error", "internal_error", "service_unavailable", "invalid_api_key",
  "rate_limit_exceeded", "insufficient_quota", "invalidparameter", "datainspectionfailed",
]);
const networkCodes = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
  "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function networkCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause ?? error : error;
  if (!cause || typeof cause !== "object" || !("code" in cause)) return undefined;
  return typeof cause.code === "string" && networkCodes.has(cause.code) ? cause.code : undefined;
}

export async function postJson<T>(config: AiConfig, endpoint: string, body: Record<string, unknown>,
  signal: AbortSignal, request: typeof fetch, parse: (data: Record<string, unknown>) => T): Promise<T> {
  let response: Response | undefined;
  let payload: unknown;
  try {
    signal.throwIfAborted();
    response = await request(`${config.baseUrl}${endpoint}`, {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
    });
    payload = response.ok ? await readJson(response) : await readJson(response).catch(() => undefined);
    if (!response.ok) throw providerError(payload, response.status);
    const data = object(payload);
    signal.throwIfAborted();
    if (data.error) throw providerError(data);
    return parse(data);
  } catch (error) {
    if (signal.aborted) throw new AiError("cancelled");
    const id = response?.headers.get("x-request-id") ?? response?.headers.get("request-id");
    const code = providerErrorCode(payload);
    const network = networkCode(error) ?? (!response ? "NO_RESPONSE" : undefined);
    const details = {
      ...(id && /^(?:req[-_])?(?:[a-f0-9]{16,64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id)
        && id !== config.apiKey ? { requestId: id } : {}),
      ...(code && providerCodes.has(code) ? { providerCode: code } : {}),
      ...(network ? { networkCode: network } : {}),
    };
    throw new AiError(error instanceof AiError ? error.code : "upstream_error", response?.status, details);
  }
}
