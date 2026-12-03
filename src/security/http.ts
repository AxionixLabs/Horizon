import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { AccessConfig } from "./config.js";
import { PLATFORM_EVENT_HEADER } from "../branding.js";

export function matchesSecret(actual: string | string[] | undefined, expected: string): boolean {
  if (typeof actual !== "string") return false;
  const left = Buffer.from(actual), right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function authorizeWebhook(settings: AccessConfig | undefined, headers: IncomingHttpHeaders, body: Buffer,
  remoteAddress?: string): boolean {
  const release = headers[PLATFORM_EVENT_HEADER] === "release";
  const github = Boolean(headers["x-github-event"]), gitlab = Boolean(headers["x-gitlab-event"]);
  if (Number(release) + Number(github) + Number(gitlab) !== 1) return false;
  if (release && settings?.releaseToken) return matchesSecret(headers.authorization, `Bearer ${settings.releaseToken}`);
  if (gitlab && settings?.gitlabToken) return matchesSecret(headers["x-gitlab-token"], settings.gitlabToken);
  if (github && settings?.githubSecret) return matchesSecret(headers["x-hub-signature-256"],
    `sha256=${createHmac("sha256", settings.githubSecret).update(body).digest("hex")}`);
  // Only the socket peer is trusted. Forwarded headers cannot grant access.
  const ip = remoteAddress?.replace(/^::ffff:/i, "");
  return Boolean(ip && (settings?.trustedWebhookIps ?? ["127.0.0.1", "::1"]).includes(ip));
}
