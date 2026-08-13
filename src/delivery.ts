import type { Channel, DeliveryJob, JobQueue, Repository } from "./domain.js";
import { createHmac } from "node:crypto";

export interface DeliveryResult { statusCode: number }
export type Deliver = (channel: Channel, job: DeliveryJob, timeoutMs: number) => Promise<DeliveryResult>;

export async function deliverHttp(channel: Channel, job: DeliveryJob, timeoutMs: number): Promise<DeliveryResult> {
  if (channel.kind === "dingtalk") return deliverDingTalk(channel, job, timeoutMs);
  const response = await fetch(channel.config.url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "RelayHub/1.0", ...channel.config.headers },
    body: JSON.stringify(job.notification),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`channel returned HTTP ${response.status}`);
  return { statusCode: response.status };
}

async function deliverDingTalk(channel: Extract<Channel, { kind: "dingtalk" }>, job: DeliveryJob, timeoutMs: number): Promise<DeliveryResult> {
  const timestamp = Date.now().toString();
  const signature = createHmac("sha256", channel.config.secret)
    .update(`${timestamp}\n${channel.config.secret}`, "utf8").digest("base64");
  const url = new URL("https://oapi.dingtalk.com/robot/send");
  url.searchParams.set("access_token", channel.config.accessToken);
  url.searchParams.set("timestamp", timestamp);
  url.searchParams.set("sign", signature);
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", "user-agent": "RelayHub/1.0" },
    body: JSON.stringify({ msgtype: "markdown", markdown: { title: job.notification.title, text: job.notification.body } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const responseText = await response.text();
  let result: { errcode?: number; errmsg?: string };
  try { result = JSON.parse(responseText) as { errcode?: number; errmsg?: string }; }
  catch { throw new Error(`DingTalk returned invalid JSON (HTTP ${response.status})`); }
  if (!response.ok || result.errcode !== 0) {
    throw new Error(`DingTalk delivery failed (HTTP ${response.status}, errcode ${result.errcode ?? "unknown"}): ${result.errmsg ?? "unknown error"}`);
  }
  return { statusCode: response.status };
}

export interface WorkerOptions {
  maxAttempts: number;
  retryBaseMs: number;
  timeoutMs: number;
}

export async function processJob(
  job: DeliveryJob, repository: Repository, queue: JobQueue, options: WorkerOptions,
  deliver: Deliver = deliverHttp,
): Promise<void> {
  const channel = await repository.getChannel(job.channelId);
  if (!channel) {
    await repository.appendDelivery({ jobId: job.id, notificationId: job.notification.id,
      channelId: job.channelId, attempt: job.attempt, status: "failed", error: "channel not found or disabled",
      createdAt: new Date().toISOString() });
    await queue.ack(job);
    return;
  }
  try {
    const result = await deliver(channel, job, options.timeoutMs);
    await repository.appendDelivery({ jobId: job.id, notificationId: job.notification.id,
      channelId: job.channelId, attempt: job.attempt, status: "delivered", statusCode: result.statusCode,
      createdAt: new Date().toISOString() });
    await queue.ack(job);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (job.attempt >= options.maxAttempts) {
      await repository.appendDelivery({ jobId: job.id, notificationId: job.notification.id,
        channelId: job.channelId, attempt: job.attempt, status: "failed", error: message,
        createdAt: new Date().toISOString() });
      await queue.ack(job);
      return;
    }
    const delay = options.retryBaseMs * 2 ** (job.attempt - 1);
    await repository.appendDelivery({ jobId: job.id, notificationId: job.notification.id,
      channelId: job.channelId, attempt: job.attempt, status: "retrying", error: message,
      createdAt: new Date().toISOString() });
    await queue.retry(job, delay);
  }
}
