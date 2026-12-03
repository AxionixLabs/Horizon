import { detailUrl } from "./config.js";
import { DingTalkMcpSessionError, validateCookies, type SessionCookie } from "./session.js";
import { PLATFORM_BRAND } from "../branding.js";

export interface McpEndpoint {
  instanceId: string;
  name: string;
  url: string;
  checkedAt: string;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DingTalkMcpSessionError("invalid_response");
  return value as Record<string, unknown>;
}

export function parseEndpoint(value: unknown, instanceId: string): McpEndpoint {
  const data = object(value);
  if (data.success !== true) throw new DingTalkMcpSessionError("upstream_unavailable");
  const result = object(data.result);
  if (String(result.instanceId) !== instanceId || result.mcpStatus !== "ENABLED" || result.expired !== false
    || result.status !== "ENABLED" || typeof result.name !== "string" || result.name.length > 200
    || typeof result.mcpURL !== "string" || result.mcpURL.length > 4_000) throw new DingTalkMcpSessionError("invalid_response");
  let url: URL;
  try { url = new URL(result.mcpURL); } catch { throw new DingTalkMcpSessionError("invalid_response"); }
  if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.port
    || url.username || url.password || url.hash || !/^\/(?:server|mserver)\/[^/]+$/.test(url.pathname)
    || !url.searchParams.get("key")) throw new DingTalkMcpSessionError("invalid_response");
  return { instanceId, name: result.name, url: url.href, checkedAt: new Date().toISOString() };
}

export async function fetchEndpoint(instanceId: string, cookies: SessionCookie[], signal: AbortSignal,
  request: typeof fetch = fetch): Promise<McpEndpoint> {
  try {
    const target = new URL(detailUrl(instanceId));
    const cookie = validateCookies(cookies).filter(c => (c.expires <= 0 || c.expires * 1_000 > Date.now())
      && domainMatches(target.hostname, c.domain)
      && (target.pathname === c.path || target.pathname.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`)))
      .sort((a, b) => b.path.length - a.path.length).map(c => `${c.name}=${c.value}`).join("; ");
    if (!cookie) throw new DingTalkMcpSessionError("login_required");
    if (cookie.length > 65_536) throw new DingTalkMcpSessionError("session_unavailable");
    const response = await request(target.href, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: { Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", Cookie: cookie,
        Referer: "https://login.dingtalk.com/", "User-Agent": `${PLATFORM_BRAND.name}-DingTalk-MCP/1.0` } });
    try {
      if ([301, 302, 303, 307, 308, 401, 403].includes(response.status)) throw new DingTalkMcpSessionError("login_required");
      if (!response.ok) throw new DingTalkMcpSessionError("upstream_unavailable");
      if (!response.headers.get("content-type")?.includes("application/json")) throw new DingTalkMcpSessionError("invalid_response");
      // The detail response includes tool schemas; cap it without retaining upstream error text.
      const reader = response.body?.getReader();
      if (!reader) throw new DingTalkMcpSessionError("invalid_response");
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.length;
          if (size > 4_000_000) throw new DingTalkMcpSessionError("invalid_response");
          chunks.push(chunk.value);
        }
      } finally { await reader.cancel().catch(() => undefined); }
      return parseEndpoint(JSON.parse(Buffer.concat(chunks).toString("utf8")), instanceId);
    } finally { await response.body?.cancel().catch(() => undefined); }
  } catch (error) {
    if (error instanceof DingTalkMcpSessionError) throw error;
    throw new DingTalkMcpSessionError("upstream_unavailable");
  }
}

function domainMatches(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  const value = domain.toLowerCase().replace(/^\./, "");
  return host === value || host.endsWith(`.${value}`);
}
