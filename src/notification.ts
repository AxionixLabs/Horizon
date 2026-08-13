import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Notification, Severity, Webhook } from "./domain.js";

export class InputError extends Error {}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function formatNotification(webhook: Webhook, payload: unknown): Notification {
  const input = record(payload);
  const event = text(input.event, "notification");
  const title = text(input.title);
  const body = text(input.body) || text(input.message);
  if (!title) throw new InputError("title is required");
  if (!body) throw new InputError("body or message is required");
  if (webhook.eventAllowlist.length > 0 && !webhook.eventAllowlist.includes(event)) {
    throw new InputError(`event '${event}' is not allowed`);
  }
  const severity = text(input.severity, "info") as Severity;
  if (!["info", "warning", "error", "critical"].includes(severity)) {
    throw new InputError("severity must be info, warning, error, or critical");
  }
  const id = randomUUID();
  const occurredAt = text(input.occurredAt, new Date().toISOString());
  if (Number.isNaN(Date.parse(occurredAt))) throw new InputError("occurredAt must be an ISO date");
  return {
    id,
    webhookId: webhook.id,
    event,
    title,
    body,
    severity,
    data: record(input.data),
    dedupKey: text(input.dedupKey, `${webhook.id}:${id}`),
    occurredAt,
    receivedAt: new Date().toISOString(),
  };
}

export function sign(secret: string, timestamp: string, rawBody: Buffer): string {
  return createHmac("sha256", secret).update(timestamp).update(".").update(rawBody).digest("hex");
}

export function verifySignature(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  rawBody: Buffer,
  maxAgeSeconds: number,
): boolean {
  if (!timestamp || !signature || !/^\d+$/.test(timestamp) || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (age > maxAgeSeconds) return false;
  const expected = Buffer.from(sign(secret, timestamp, rawBody), "hex");
  const actual = Buffer.from(signature, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function verifyGitHubSignature(secret: string, signature: string | undefined, rawBody: Buffer): boolean {
  if (!signature || !/^sha256=[a-f\d]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function verifyToken(secret: string, token: string | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(secret);
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function verifyGitLabSignature(
  signingToken: string,
  messageId: string | undefined,
  timestamp: string | undefined,
  signatures: string | undefined,
  rawBody: Buffer,
  maxAgeSeconds: number,
): boolean {
  if (!signingToken.startsWith("whsec_") || !messageId || !timestamp || !signatures || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > maxAgeSeconds) return false;
  let key: Buffer;
  try { key = Buffer.from(signingToken.slice(6), "base64"); }
  catch { return false; }
  if (key.length === 0) return false;
  const expected = `v1,${createHmac("sha256", key).update(messageId).update(".").update(timestamp).update(".").update(rawBody).digest("base64")}`;
  return signatures.split(" ").some((signature) => {
    const left = Buffer.from(expected);
    const right = Buffer.from(signature);
    return left.length === right.length && timingSafeEqual(left, right);
  });
}
