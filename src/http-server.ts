import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AppConfig } from "./config.js";
import type { Channel, JobQueue, Repository, Webhook } from "./domain.js";
import { NotificationBus } from "./bus.js";
import { InputError, verifyGitHubSignature, verifyGitLabSignature, verifySignature, verifyToken } from "./notification.js";

const BODY_LIMIT = 1024 * 1024;

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > BODY_LIMIT) throw new InputError("request body exceeds 1 MiB");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function authorized(request: IncomingMessage, expected: string): boolean {
  const provided = request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError("JSON object required");
  return value as Record<string, unknown>;
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new InputError(`${name} is required`);
  return value.trim();
}

function strings(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new InputError(`${name} must be an array of strings`);
  }
  return value;
}

function choice<T extends string>(value: unknown, name: string, choices: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !choices.includes(value as T)) {
    throw new InputError(`${name} must be one of: ${choices.join(", ")}`);
  }
  return value as T;
}

function parseJson(raw: Buffer): unknown {
  try { return JSON.parse(raw.toString("utf8")); }
  catch { throw new InputError("invalid JSON body"); }
}

export function createHttpServer(repository: Repository, queue: JobQueue, config: AppConfig): Server {
  const bus = new NotificationBus(repository, queue);
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (request.method === "GET" && url.pathname === "/health") {
        send(response, 200, { status: "ok" }); return;
      }
      const webhookMatch = url.pathname.match(/^\/v1\/webhooks\/([^/]+)$/);
      if (request.method === "POST" && webhookMatch) {
        const webhook = await repository.getWebhookByKey(decodeURIComponent(webhookMatch[1]!));
        if (!webhook) { send(response, 404, { error: "webhook not found" }); return; }
        const raw = await readBody(request);
        const provider = webhook.provider ?? "relay";
        const valid = provider === "github"
          ? verifyGitHubSignature(webhook.secret, request.headers["x-hub-signature-256"] as string | undefined, raw)
          : provider === "gitlab"
            ? request.headers["webhook-signature"]
              ? verifyGitLabSignature(webhook.secret, request.headers["webhook-id"] as string | undefined,
                request.headers["webhook-timestamp"] as string | undefined,
                request.headers["webhook-signature"] as string | undefined, raw, config.webhookMaxAgeSeconds)
              : verifyToken(webhook.secret, request.headers["x-gitlab-token"] as string | undefined)
            : verifySignature(webhook.secret, request.headers["x-relay-timestamp"] as string | undefined,
              request.headers["x-relay-signature"] as string | undefined, raw, config.webhookMaxAgeSeconds);
        if (!valid) {
          send(response, 401, { error: "invalid webhook signature" }); return;
        }
        if (webhook.formatter === "github-gitlab-push") {
          const githubEvent = request.headers["x-github-event"];
          const gitlabEvent = request.headers["x-gitlab-event"];
          if ((provider === "github" && githubEvent !== "push") ||
              (provider === "gitlab" && gitlabEvent !== "Push Hook" && gitlabEvent !== "Tag Push Hook")) {
            throw new InputError("github-gitlab-push formatter only accepts push events");
          }
        }
        const result = await bus.publish(webhook, parseJson(raw));
        send(response, result.duplicate ? 200 : 202, result); return;
      }
      if (url.pathname.startsWith("/v1/admin/")) {
        if (!authorized(request, config.adminApiKey)) { send(response, 401, { error: "unauthorized" }); return; }
        const deliveryMatch = url.pathname.match(/^\/v1\/admin\/deliveries\/([0-9a-f-]+)$/i);
        if (request.method === "GET" && deliveryMatch) {
          send(response, 200, { deliveries: await repository.listDeliveries(deliveryMatch[1]!) }); return;
        }
        if (request.method === "POST" && url.pathname === "/v1/admin/channels") {
          const input = object(parseJson(await readBody(request)));
          const kind = choice(input.kind, "kind", ["http", "dingtalk"] as const, "http");
          let channel: Channel;
          if (kind === "dingtalk") {
            channel = { id: typeof input.id === "string" ? input.id : randomUUID(), name: string(input.name, "name"),
              kind, enabled: input.enabled !== false,
              config: { accessToken: string(input.accessToken, "accessToken"), secret: string(input.secret, "secret") } };
          } else {
            const target = new URL(string(input.url, "url"));
            if (!["http:", "https:"].includes(target.protocol)) throw new InputError("url must use http or https");
            channel = { id: typeof input.id === "string" ? input.id : randomUUID(),
              name: string(input.name, "name"), kind, enabled: input.enabled !== false,
              config: { url: target.toString(), headers: object(input.headers ?? {}) as Record<string, string> } };
            if (Object.values(channel.config.headers ?? {}).some((value) => typeof value !== "string")) {
              throw new InputError("headers values must be strings");
            }
          }
          await repository.saveChannel(channel);
          const result = channel.kind === "dingtalk"
            ? { ...channel, config: { accessToken: "***", secret: "***" } }
            : channel;
          send(response, 201, result); return;
        }
        if (request.method === "POST" && url.pathname === "/v1/admin/webhooks") {
          const input = object(parseJson(await readBody(request)));
          const webhook: Webhook = { id: typeof input.id === "string" ? input.id : randomUUID(),
            name: string(input.name, "name"), key: string(input.key, "key"),
            secret: typeof input.secret === "string" ? input.secret : randomBytes(32).toString("hex"),
            enabled: input.enabled !== false, channelIds: strings(input.channelIds, "channelIds"),
            eventAllowlist: strings(input.eventAllowlist, "eventAllowlist"),
            provider: choice(input.provider, "provider", ["relay", "github", "gitlab"] as const, "relay"),
            formatter: choice(input.formatter, "formatter", ["generic", "github-gitlab-push"] as const, "generic") };
          await repository.saveWebhook(webhook); send(response, 201, webhook); return;
        }
      }
      send(response, 404, { error: "not found" });
    } catch (error) {
      if (error instanceof InputError || error instanceof TypeError) {
        send(response, 400, { error: error.message });
      } else {
        console.error(error); send(response, 500, { error: "internal server error" });
      }
    }
  });
}
