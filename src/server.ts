import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Config } from "./config.js";
import { createDefaultRelayApplication, type RelayApplication } from "./application.js";
import { normalizePushEvent } from "./events/normalizer.js";
import { InvalidReleaseEventError, normalizeReleaseEvent } from "./events/release.js";
import { InvalidPipelineEventError, normalizePipelineFailure } from "./events/pipeline.js";
import { authorizeWebhook } from "./security/http.js";
import { ApiRequestBodyError } from "./core/http-routes.js";
import { rejectCrossOriginWrite } from "./security/module.js";
import { eventStreamResponder } from "./http/event-stream.js";
import { PLATFORM_EVENT_HEADER } from "./branding.js";

const MAX_BODY_BYTES = 1024 * 1024;
// Push hooks include changed file paths even though notifications only use commit summaries.
const MAX_WEBHOOK_BODY_BYTES = 16 * 1024 * 1024;

class RequestBodyTooLargeError extends Error {}
class InvalidJsonError extends SyntaxError {}

function requestId(request: IncomingMessage): string {
  const value = request.headers["x-request-id"];
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : randomUUID();
}

function json(response: ServerResponse, status: number, value: unknown,
  headers: Readonly<Record<string, string>> = {}): void {
  response.writeHead(status, { ...headers, "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

function redirectToLogin(response: ServerResponse, target: URL): void {
  const returnTo = `${target.pathname}${target.search}`;
  const location = `/management?returnTo=${encodeURIComponent(returnTo)}`;
  response.writeHead(302, { location, "cache-control": "no-store" });
  response.end();
}

function byteStream(value: unknown): value is AsyncIterable<Uint8Array> {
  return Boolean(value && typeof value === "object" && Symbol.asyncIterator in value
    && typeof (value as Record<PropertyKey, unknown>)[Symbol.asyncIterator] === "function");
}

async function binary(response: ServerResponse, status: number, body: AsyncIterable<Uint8Array>,
  headers: Readonly<Record<string, string>> = {}): Promise<void> {
  response.writeHead(status, { "content-type": "application/octet-stream", ...headers });
  await pipeline(Readable.from(body), response);
}

async function readBody(request: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > limit) throw new RequestBodyTooLargeError(`request body exceeds ${limit / (1024 * 1024)} MiB`);
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const body = await readBody(request);
  if (body.length === 0) return {};
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() === "application/x-www-form-urlencoded") {
    return Object.fromEntries(new URLSearchParams(body.toString("utf8")));
  }
  try { return JSON.parse(body.toString("utf8")); }
  catch { throw new InvalidJsonError("invalid JSON"); }
}

export function createRelayServer(config: Config, application: RelayApplication = createDefaultRelayApplication(config)): Server {
  return createRelayHttpServer(config, application);
}

export function createRelayHttpServer(config: Pick<Config, "releaseId" | "access"> & {
  notificationQueue: Pick<Config["notificationQueue"], "driver">;
}, application: RelayApplication): Server {
  const server = createServer(async (request, response) => {
    const correlationId = requestId(request);
    response.setHeader("x-request-id", correlationId);
    const url = new URL(request.url ?? "/", "http://localhost");
    // 设备资产接口联调日志：记录请求头与最终状态码，便于前端定位 400/403。
    if (url.pathname.startsWith("/device-assets/")) {
      console.warn(JSON.stringify({ event: "device-assets.request", method: request.method, path: url.pathname,
        query: url.search, account: request.headers["x-client-account"] ?? null,
        contentType: request.headers["content-type"] ?? null, origin: request.headers.origin ?? null,
        contentLength: request.headers["content-length"] ?? null }));
      response.on("finish", () => console.warn(JSON.stringify({ event: "device-assets.response",
        method: request.method, path: url.pathname, status: response.statusCode })));
    }
    if (request.method === "GET" && url.pathname === "/health") {
      json(response, 200, { status: "ok" });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/v1/runtime") {
      json(response, 200, { releaseId: config.releaseId ?? "development", modules: application.listModules(), events: application.events.status() });
      return;
    }
    if (request.method !== "POST" || url.pathname !== "/webhook") {
      try {
        const route = application.http.resolve(request.method ?? "GET", url.pathname);
        if (!route) {
          json(response, 404, { error: "not found" }); return;
        }
        const authenticator = application.getAuthenticator();
        if (route.access || route.requiredPermissions?.length || url.pathname.startsWith("/api/v1/auth/")) {
          const denied = rejectCrossOriginWrite({ method: request.method ?? "GET", headers: request.headers });
          if (denied) { json(response, denied.status, denied.body); return; }
        }
        let principal;
        try {
          principal = await authenticator?.authenticate({ method: request.method ?? "GET", url, headers: request.headers, remoteAddress: request.socket.remoteAddress });
        } catch {
          json(response, 503, { error: "认证服务暂不可用", code: "AUTH_UNAVAILABLE" }); return;
        }
        if (route.access || route.requiredPermissions?.length) response.setHeader("cache-control", "no-store");
        if (route.access || route.requiredPermissions?.length) {
          if (!authenticator) {
            json(response, 503, { error: "认证服务不可用", code: "AUTH_UNAVAILABLE" }); return;
          }
          const denied = authenticator.authorize(principal, route);
          if (denied) {
            // Human-facing report links are commonly opened from DingTalk's
            // external browser, where the platform session cookie is absent.
            // Keep the report protected, but send the browser to the login
            // screen instead of exposing an API-shaped AUTH_REQUIRED payload.
            if ((denied.status === 401 || principal?.passwordChangeRequired) && request.method === "GET" && (url.pathname === "/reports/qa" || /^\/api\/v1\/test-reports\/[A-Za-z0-9_-]{8,128}\/page$/.test(url.pathname))) {
              redirectToLogin(response, url); return;
            }
            json(response, denied.status, denied.body, denied.headers); return;
          }
        }
        const rejected = route.authorize?.(request.headers);
        if (rejected) { json(response, rejected.status, rejected.body, rejected.headers); return; }
        const body = request.method === "GET" || request.method === "HEAD" ? {}
          : route.bodyParser?.parseStream
            ? await route.bodyParser.parseStream(request, request.headers)
            : route.bodyParser
              ? await route.bodyParser.parse(await readBody(request, route.bodyParser.maxBytes), request.headers)
              : await readJson(request);
        const requestAbort = new AbortController();
        request.once("aborted", () => requestAbort.abort());
        response.once("close", () => { if (!response.writableEnded) requestAbort.abort(); });
        const result = await route.handle({
          method: request.method ?? "GET",
          url,
          headers: request.headers,
          body,
          remoteAddress: request.socket.remoteAddress,
          requestId: correlationId,
          signal: requestAbort.signal,
          ...(principal ? { principal } : {}),
        });
        if (result.contentType === "text/event-stream" && byteStream(result.body)) {
          await sendEvents(response, result.body as unknown as AsyncIterable<string>, async () => {
            try {
              const current = await authenticator?.authenticate({ method: request.method ?? "GET", url, headers: request.headers, remoteAddress: request.socket.remoteAddress });
              return Boolean(authenticator && !authenticator.authorize(current, route));
            } catch { return false; }
          }, requestAbort.signal);
        } else if (result.contentType === "text/html" && typeof result.body === "string") {
          response.writeHead(result.status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
            "x-content-type-options": "nosniff", "content-security-policy": result.contentSecurityPolicy
              ?? "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
          response.end(result.body);
        } else if (result.contentType === "application/octet-stream" && byteStream(result.body)) {
          try { await binary(response, result.status, result.body, result.headers); }
          catch (error) {
            console.error(JSON.stringify({ event: "http.response.stream.error", requestId: correlationId,
              error: error instanceof Error ? error.message : "response stream failed" }));
            response.destroy();
          }
        } else json(response, result.status, result.body, result.headers);
      } catch (error) {
        // 设备资产接口的错误也要带 CORS 头，否则浏览器只能看到网络错误。
        const cors = url.pathname.startsWith("/device-assets/")
          ? { "access-control-allow-origin": "*" } : undefined;
        if (error instanceof InvalidJsonError || error instanceof URIError) {
          json(response, 400, { error: error.message }, cors); return;
        }
        if (error instanceof RequestBodyTooLargeError) { json(response, 413, { error: error.message }, cors); return; }
        if (error instanceof ApiRequestBodyError) { json(response, error.status, { error: error.message }, cors); return; }
        console.error(JSON.stringify({ event: "http.request.error", requestId: correlationId,
          error: error instanceof Error ? error.message : "request failed" }));
        json(response, 500, { error: error instanceof Error ? error.message : "request failed" }, cors);
      }
      return;
    }

    try {
      const body = await readBody(request, MAX_WEBHOOK_BODY_BYTES);
      if (!request.headers[PLATFORM_EVENT_HEADER] && !request.headers["x-github-event"] && !request.headers["x-gitlab-event"]) {
        if (body.length > MAX_BODY_BYTES) throw new RequestBodyTooLargeError("request body exceeds 1 MiB");
        let payload: unknown;
        try { payload = JSON.parse(body.toString("utf8")); }
        catch { json(response, 400, { error: "invalid JSON" }); return; }
        const zentao = application.http.resolve("POST", "/webhook");
        if (zentao && payload && typeof payload === "object" && !Array.isArray(payload)
          && ("objectType" in payload || "objectID" in payload || "text" in payload)) {
          const result = await zentao.handle({ method: "POST", url, headers: request.headers, body: payload,
            remoteAddress: request.socket.remoteAddress, requestId: correlationId });
          json(response, result.status, result.body);
          return;
        }
        json(response, 400, { error: "unsupported webhook provider" }); return;
      }
      if (!authorizeWebhook(config.access, request.headers, body, request.socket.remoteAddress)) {
        json(response, 401, { error: "Webhook source is not authorized" }); return;
      }
      if (request.headers[PLATFORM_EVENT_HEADER] === "release") {
        let payload: unknown;
        try { payload = JSON.parse(body.toString("utf8")); }
        catch { json(response, 400, { error: "invalid JSON" }); return; }
        const event = normalizeReleaseEvent(payload);
        await application.events.publish(event);
        const queued = config.notificationQueue.driver === "redis";
        json(response, queued ? 202 : 200, { success: true, queued, eventId: event.id, type: "release" });
        return;
      }
      const githubEvent = request.headers["x-github-event"];
      const gitlabEvent = request.headers["x-gitlab-event"];
      if (gitlabEvent === "Pipeline Hook") {
        let payload: unknown;
        try { payload = JSON.parse(body.toString("utf8")); }
        catch { json(response, 400, { error: "invalid JSON" }); return; }
        if (application.capabilities.list().some(capability => capability.name === "pipelines.failures.accept")) {
          const result = await application.capabilities.invoke("pipelines.failures.accept", payload) as { queued?: boolean; ignored?: boolean };
          json(response, result.queued || result.ignored ? 202 : 200, result);
          return;
        }
        const event = normalizePipelineFailure(payload);
        if (!event) { json(response, 202, { ignored: true, reason: "not a failed pipeline" }); return; }
        await application.events.publish(event);
        const queued = config.notificationQueue.driver === "redis";
        json(response, queued ? 202 : 200, { success: true, queued, eventId: event.id, type: "pipeline" });
        return;
      }
      if (githubEvent) {
        if (githubEvent !== "push") { json(response, 202, { ignored: true, reason: "not a push event" }); return; }
      } else if (gitlabEvent) {
        if (gitlabEvent !== "Push Hook" && gitlabEvent !== "Tag Push Hook") {
          json(response, 202, { ignored: true, reason: "not a push event" }); return;
        }
      } else {
        json(response, 400, { error: "unsupported webhook provider" }); return;
      }

      let payload: unknown;
      try { payload = JSON.parse(body.toString("utf8")); }
      catch { json(response, 400, { error: "invalid JSON" }); return; }
      const source = githubEvent ? "github" : "gitlab";
      const event = normalizePushEvent(payload, source);
      await application.events.publish(event);
      const commitCount = Array.isArray((payload as { commits?: unknown }).commits)
        ? (payload as { commits: unknown[] }).commits.length : 0;
      const queued = config.notificationQueue.driver === "redis";
      json(response, queued ? 202 : 200, { success: true, queued, commits: commitCount, eventId: event.id });
    } catch (error) {
      console.error(JSON.stringify({ event: "http.webhook.error", requestId: correlationId,
        error: error instanceof Error ? error.message : "relay failed" }));
      const status = error instanceof RequestBodyTooLargeError ? 413
        : error instanceof InvalidReleaseEventError || error instanceof InvalidPipelineEventError ? 400 : 502;
      json(response, status, { error: error instanceof Error ? error.message : "relay failed" });
    }
  });
  // Bound slowloris connections independently from external delivery timeouts.
  server.requestTimeout = 120_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  const sendEvents = eventStreamResponder(server);
  return server;
}
