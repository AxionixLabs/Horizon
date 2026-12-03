import { beginWrite } from "./request-activity.js";
import { AUTH_CHANGED_EVENT } from "./auth-events.js";
import { PLATFORM_NAMESPACE } from "../../src/branding.js";

/** Same-origin JSON transport shared by React and the remaining migration bridge.
 * Mutations are never retried automatically: a lost response may still mean saved. */
export class ApiError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message: string, readonly status?: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    if (details && typeof details === "object" && !Array.isArray(details)) {
      this.details = details as Record<string, unknown>;
    }
  }
}

export async function requestJson<T = unknown>(path: string, options: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  if (!path.startsWith("/api/") || path.includes("\\")) throw new ApiError("请求地址无效");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const headers = new Headers(options.headers);
  headers.set("accept", "application/json");
  if (options.body != null && !(options.body instanceof FormData) && !headers.has("content-type")) headers.set("content-type", "application/json");
  const endWrite = ["GET", "HEAD"].includes((options.method ?? "GET").toUpperCase()) ? undefined : beginWrite();
  try {
    const response = await fetch(path, { ...options, headers, signal, credentials: "same-origin" });
    if (response.status === 204) return undefined as T;
    let value: unknown;
    try { value = await response.json(); } catch {
      if (signal.aborted) throw signal.reason;
      throw new ApiError(response.ok ? "服务器返回的数据格式不完整，请刷新重试" : "请求失败，请稍后重试", response.status);
    }
    if (!response.ok) {
      if (response.status === 401 && path !== "/api/v1/auth/login") window.dispatchEvent(new Event(`${PLATFORM_NAMESPACE}:session-expired`));
      if (response.status === 403 && path !== "/api/v1/auth/me") window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
      const message = value && typeof value === "object" && "error" in value && typeof value.error === "string" ? value.error.slice(0, 500) : "请求失败，请稍后重试";
      throw new ApiError(message, response.status, value);
    }
    return value as T;
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (controller.signal.aborted) throw new ApiError("请求超时，请刷新确认操作结果后再试");
    if (error instanceof ApiError) throw error;
    throw new ApiError("连接中断，请检查网络后刷新确认操作结果");
  } finally { clearTimeout(timeout); endWrite?.(); }
}
