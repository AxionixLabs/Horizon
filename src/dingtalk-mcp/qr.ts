import QRCode from "qrcode";
import { randomUUID } from "node:crypto";
import { detailUrl } from "./config.js";
import { parseEndpoint, type McpEndpoint } from "./client.js";
import { DingTalkMcpSessionError, validateCookies, type SessionCookie } from "./session.js";
import type { DingTalkMcpSessionConfig } from "./config.js";

const LOGIN_ORIGIN = "https://login.dingtalk.com";
const REDIRECT_HOSTS = new Set(["aihub.dingtalk.com", "login.dingtalk.com"]);
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36";
const SESSION_TTL_MS = 5 * 60_000;

export type QrLoginStatus = "waiting" | "scanned" | "authenticated" | "expired" | "failed";

export interface QrLoginProfile {
  name?: string;
  userId?: string;
  corpId?: string;
}

export interface QrLoginSnapshot {
  id: string;
  status: QrLoginStatus;
  expiresAt: string;
  endpoint?: McpEndpoint;
  profile?: QrLoginProfile;
  error?: "login_required" | "upstream_unavailable" | "invalid_response";
}

interface QrLoginSession {
  id: string;
  instanceId: string;
  code: string;
  redirectUri: string;
  authUrl: string;
  cookies: SessionCookie[];
  exclusiveCorpId?: string;
  expiresAt: number;
  status: QrLoginStatus;
  endpoint?: McpEndpoint;
  profile?: QrLoginProfile;
  error?: QrLoginSnapshot["error"];
}

function formUrl(instanceId: string, clientId: string): { authUrl: string; redirectUri: string } {
  const callback = `https://aihub.dingtalk.com/dingtalk_sso_call_back?continue=${encodeURIComponent(detailUrl(instanceId))}`;
  const params = new URLSearchParams({ redirect_uri: callback, response_type: "code", client_id: clientId, scope: "openid corpid" });
  const authUrl = `${LOGIN_ORIGIN}/oauth2/challenge.htm?${params}`;
  return { authUrl, redirectUri: callback };
}

function cookieHeader(cookies: SessionCookie[], target: URL): string {
  if (!cookies.length) return "";
  return validateCookies(cookies)
    .filter(cookie => (cookie.expires <= 0 || cookie.expires * 1_000 > Date.now())
      && domainMatches(target.hostname, cookie.domain)
      && (target.pathname === cookie.path || target.pathname.startsWith(cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`)))
    .sort((left, right) => right.path.length - left.path.length)
    .map(cookie => `${cookie.name}=${cookie.value}`).join("; ");
}

function domainMatches(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  const value = domain.toLowerCase().replace(/^\./, "");
  return host === value || host.endsWith(`.${value}`);
}

function safeRedirect(value: string, current: string): string {
  const next = new URL(value, current);
  if (next.protocol !== "https:" || !REDIRECT_HOSTS.has(next.hostname.toLowerCase())) throw new Error();
  return next.href;
}

function mergeSetCookies(cookies: SessionCookie[], response: Response, responseUrl: string): SessionCookie[] {
  const values = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const url = new URL(responseUrl);
  const next = new Map(cookies.map(cookie => [`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie]));
  for (const header of values) {
    const parts = header.split(";").map(value => value.trim());
    const first = parts.shift();
    if (!first) continue;
    const separator = first.indexOf("=");
    if (separator <= 0) continue;
    const attributes = new Map(parts.map(part => {
      const index = part.indexOf("=");
      return index > 0 ? [part.slice(0, index).toLowerCase(), part.slice(index + 1)] as const : [part.toLowerCase(), ""] as const;
    }));
    const domain = attributes.get("domain") || url.hostname;
    const path = attributes.get("path") || "/";
    const expires = attributes.get("max-age") === "0" ? 0 : attributes.get("expires") ? Date.parse(attributes.get("expires")!) / 1_000 : -1;
    const cookie = { name: first.slice(0, separator), value: first.slice(separator + 1), domain, path,
      expires: Number.isFinite(expires) ? expires : -1, secure: attributes.has("secure") };
    try { validateCookies([cookie]); } catch { continue; }
    const key = `${domain}|${path}|${cookie.name}`;
    if (cookie.value === "") next.delete(key); else next.set(key, cookie);
  }
  return [...next.values()];
}

function resultObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function organizationId(value: unknown): string | undefined {
  if ((typeof value === "string" || typeof value === "number") && String(value).length <= 128
    && !/[\r\n]/.test(String(value))) return String(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  for (const key of ["corpId", "orgId", "organizationId", "id"]) {
    const candidate = item[key];
    if ((typeof candidate === "string" || typeof candidate === "number") && String(candidate).length <= 128
      && !/[\r\n]/.test(String(candidate))) return String(candidate);
  }
  return undefined;
}

export class DingTalkQrLoginService {
  private readonly sessions = new Map<string, QrLoginSession>();
  constructor(private readonly config: DingTalkMcpSessionConfig, private readonly request: typeof fetch = fetch) {}

  async start(): Promise<{ id: string; qrDataUrl: string; expiresAt: string }> {
    this.cleanup();
    const { authUrl, redirectUri } = formUrl(this.config.instanceId, this.config.oauthClientId);
    let initial: Response;
    try { initial = await this.request(authUrl, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { Accept: "text/html", "User-Agent": USER_AGENT } }); }
    catch { throw new DingTalkMcpSessionError("upstream_unavailable"); }
    let cookies = mergeSetCookies([], initial, authUrl);
    cancelBody(initial);
    const params = new URLSearchParams({ redirect_uri: redirectUri, response_type: "code", client_id: this.config.oauthClientId,
      scope: "openid corpid", pdmTitle: "RelayHub Web", pdmModel: "RelayHub" });
    let generated: Response;
    try {
      generated = await this.request(`${LOGIN_ORIGIN}/oauth2/generate_qrcode`, { method: "POST", redirect: "manual",
        signal: AbortSignal.timeout(30_000), headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Origin: LOGIN_ORIGIN, Referer: authUrl, "User-Agent": USER_AGENT, Cookie: cookieHeader(cookies, new URL(LOGIN_ORIGIN)) }, body: params });
    } catch { throw new DingTalkMcpSessionError("upstream_unavailable"); }
    cookies = mergeSetCookies(cookies, generated, `${LOGIN_ORIGIN}/oauth2/generate_qrcode`);
    const data = await json(generated);
    if (data?.success !== true || typeof data.result !== "string") throw new DingTalkMcpSessionError("upstream_unavailable");
    let qr: URL;
    try { qr = new URL(data.result); } catch { throw new DingTalkMcpSessionError("invalid_response"); }
    if (qr.origin !== LOGIN_ORIGIN || qr.pathname !== "/oauth2/qr_confirm.htm") throw new DingTalkMcpSessionError("invalid_response");
    const code = qr.searchParams.get("code");
    if (!code || code.length > 256) throw new DingTalkMcpSessionError("invalid_response");
    const id = cryptoRandomId();
    const expiresAt = Date.now() + SESSION_TTL_MS;
    this.sessions.set(id, { id, instanceId: this.config.instanceId, code, redirectUri, authUrl, cookies,
      expiresAt, status: "waiting" });
    return { id, qrDataUrl: await QRCode.toDataURL(qr.href, { width: 360, margin: 2, errorCorrectionLevel: "M" }), expiresAt: new Date(expiresAt).toISOString() };
  }

  async poll(id: string): Promise<QrLoginSnapshot> {
    const session = this.sessions.get(id);
    if (!session) throw new DingTalkMcpSessionError("login_required");
    if (session.status === "authenticated" || session.status === "failed") return snapshot(session);
    if (Date.now() >= session.expiresAt) { session.status = "expired"; return snapshot(session); }
    const params = new URLSearchParams({ redirect_uri: session.redirectUri, response_type: "code", client_id: this.config.oauthClientId,
      scope: "openid corpid", code: session.code, exclusiveCorpId: session.exclusiveCorpId ?? "", stayLogin: "false",
      pdmTitle: "RelayHub Web", pdmModel: "RelayHub" });
    let response: Response;
    try {
      response = await this.request(`${LOGIN_ORIGIN}/oauth2/login_with_qr`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Origin: LOGIN_ORIGIN,
          Referer: session.authUrl, "User-Agent": USER_AGENT, Cookie: cookieHeader(session.cookies, new URL(LOGIN_ORIGIN)) }, body: params });
    } catch { throw new DingTalkMcpSessionError("upstream_unavailable"); }
    session.cookies = mergeSetCookies(session.cookies, response, `${LOGIN_ORIGIN}/oauth2/login_with_qr`);
    const data = await json(response);
    if (data.success !== true) {
      if (String(data.errorCode) === "11041") { session.status = "scanned"; return snapshot(session); }
      if (["11019", "11021", "283960126"].includes(String(data.errorCode))) return snapshot(session);
      session.status = "failed"; session.error = "login_required"; return snapshot(session);
    }
    const result = resultObject(data.result);
    const profile = result ? loginProfile(result) : undefined;
    if (profile) session.profile = { ...session.profile, ...profile };
    const organizations = result && Array.isArray(result.orgList) ? result.orgList.map(organizationId).filter((value): value is string => Boolean(value)) : [];
    if (result?.chooseOrganization === true) {
      if (session.exclusiveCorpId) {
        session.status = "failed"; session.error = "login_required"; return snapshot(session);
      }
      if (organizations.length !== 1) {
        session.status = "failed"; session.error = "login_required"; return snapshot(session);
      }
      session.exclusiveCorpId = organizations[0]!;
    }
    // The DingTalk web client submits confirm_auth as a form POST. A GET may
    // return an empty JSON body even though the QR login has already passed.
    const confirmParams = new URLSearchParams({ redirect_uri: session.redirectUri, response_type: "code", client_id: this.config.oauthClientId,
      scope: "openid corpid",
      corpId: session.exclusiveCorpId ?? "",
      secondaryValidationResult: typeof result?.secondaryValidationResult === "string" ? result.secondaryValidationResult : "",
      pdmTitle: "RelayHub Web", pdmModel: "RelayHub",
    });
    let confirmed: Response;
    try {
      confirmed = await this.request(`${LOGIN_ORIGIN}/oauth2/confirm_auth`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Origin: LOGIN_ORIGIN,
          Referer: session.authUrl, "User-Agent": USER_AGENT, Cookie: cookieHeader(session.cookies, new URL(LOGIN_ORIGIN)) }, body: confirmParams });
    } catch { throw new DingTalkMcpSessionError("upstream_unavailable"); }
    session.cookies = mergeSetCookies(session.cookies, confirmed, `${LOGIN_ORIGIN}/oauth2/confirm_auth`);
    const confirmData = await json(confirmed);
    if (confirmData.success === false) {
      session.status = "failed";
      session.error = "login_required";
      return snapshot(session);
    }
    const confirmResult = resultObject(confirmData.result);
    const confirmedProfile = confirmResult ? loginProfile(confirmResult) : undefined;
    if (confirmedProfile) session.profile = { ...session.profile, ...confirmedProfile };
    const confirmedUrl = typeof confirmData.url === "string" ? confirmData.url
      : typeof confirmResult?.url === "string" ? confirmResult.url
        : confirmed.headers.get("location") ?? undefined;
    let startUrl = session.redirectUri;
    if (confirmedUrl) {
      try { startUrl = safeRedirect(confirmedUrl, `${LOGIN_ORIGIN}/oauth2/confirm_auth`); }
      catch { throw new DingTalkMcpSessionError("invalid_response"); }
    }
    const readEndpoint = async (startUrl: string): Promise<McpEndpoint | undefined> => {
      let endpointUrl = startUrl;
      let endpointResponse: Response;
      for (let redirects = 0; ; redirects++) {
        try {
          endpointResponse = await this.request(endpointUrl, { redirect: "manual", signal: AbortSignal.timeout(30_000),
            headers: { Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.7", Referer: LOGIN_ORIGIN + "/", "User-Agent": USER_AGENT,
              Cookie: cookieHeader(session.cookies, new URL(endpointUrl)) } });
        } catch { return undefined; }
        session.cookies = mergeSetCookies(session.cookies, endpointResponse, endpointUrl);
        if (endpointResponse.status < 300 || endpointResponse.status >= 400) break;
        const location = endpointResponse.headers.get("location");
        cancelBody(endpointResponse);
        if (!location || redirects >= 4) return undefined;
        try { endpointUrl = safeRedirect(location, endpointUrl); } catch { return undefined; }
      }
      if (endpointResponse.status !== 200) { cancelBody(endpointResponse); return undefined; }
      try {
        const value = JSON.parse(await endpointResponse.text());
        if (!resultObject(value?.result)) return undefined;
        return parseEndpoint(value, session.instanceId);
      } catch { return undefined; }
    };
    const endpoint = await readEndpoint(startUrl) ?? await readEndpoint(detailUrl(session.instanceId));
    if (!endpoint) throw new DingTalkMcpSessionError("upstream_unavailable");
    try {
      session.endpoint = endpoint;
      session.status = "authenticated";
      session.cookies = [];
      return snapshot(session);
    } catch {
      session.status = "failed"; session.error = "login_required"; return snapshot(session);
    }
  }

  close(): void { this.sessions.clear(); }
  private cleanup(): void { for (const [id, value] of this.sessions) if (Date.now() >= value.expiresAt) this.sessions.delete(id); }
}

function snapshot(session: QrLoginSession): QrLoginSnapshot {
  return { id: session.id, status: session.status, expiresAt: new Date(session.expiresAt).toISOString(),
    ...(session.endpoint ? { endpoint: session.endpoint } : {}), ...(session.profile ? { profile: session.profile } : {}),
    ...(session.error ? { error: session.error } : {}) };
}

function loginProfile(value: Record<string, unknown>): QrLoginProfile | undefined {
  const text = (candidate: unknown): string | undefined => typeof candidate === "string" && candidate.trim() && candidate.length <= 256
    && !/[\r\n]/.test(candidate) ? candidate.trim() : undefined;
  const name = text(value.nick ?? value.name);
  const userId = text(value.exclusiveUserId ?? value.userId ?? value.uid);
  const corpId = text(value.exclusiveCorpId ?? value.corpId ?? value.orgId);
  if (!name && !userId && !corpId) return undefined;
  return { ...(name ? { name } : {}), ...(userId ? { userId } : {}), ...(corpId ? { corpId } : {}) };
}

async function json(response: Response): Promise<Record<string, unknown>> {
  try { const value: unknown = await response.json(); return resultObject(value) ?? {}; }
  catch { return {}; }
}

function cryptoRandomId(): string {
  return randomUUID();
}

function cancelBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}
