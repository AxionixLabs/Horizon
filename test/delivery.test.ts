import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { deliverHttp, processJob } from "../src/delivery.js";
import type { DeliveryJob } from "../src/domain.js";
import { MemoryQueue, MemoryRepository } from "./fakes.js";

const job: DeliveryJob = { id: "00000000-0000-4000-8000-000000000003", channelId: "channel", attempt: 1,
  notification: { id: "00000000-0000-4000-8000-000000000004", webhookId: "webhook", event: "test",
    title: "Test", body: "Body", severity: "info", data: {}, dedupKey: "x",
    occurredAt: new Date().toISOString(), receivedAt: new Date().toISOString() } };

describe("delivery worker", () => {
  it("retries transient failures with exponential delay", async () => {
    const repository = new MemoryRepository();
    const queue = new MemoryQueue();
    repository.channels.set("channel", { id: "channel", name: "test", kind: "http", enabled: true, config: { url: "http://example.test" } });
    await processJob(job, repository, queue, { maxAttempts: 3, retryBaseMs: 100, timeoutMs: 50 }, async () => { throw new Error("offline"); });
    assert.equal(repository.deliveries.at(-1)?.status, "retrying");
    assert.equal(queue.retries[0]?.job.attempt, 2);
    assert.equal(queue.retries[0]?.delay, 100);
  });

  it("acks and records successful delivery", async () => {
    const repository = new MemoryRepository();
    const queue = new MemoryQueue();
    repository.channels.set("channel", { id: "channel", name: "test", kind: "http", enabled: true, config: { url: "http://example.test" } });
    await processJob(job, repository, queue, { maxAttempts: 3, retryBaseMs: 100, timeoutMs: 50 }, async () => ({ statusCode: 204 }));
    assert.equal(repository.deliveries.at(-1)?.status, "delivered");
    assert.equal(repository.deliveries.at(-1)?.statusCode, 204);
    assert.equal(queue.acked.length, 1);
  });

  it("signs and sends DingTalk Markdown messages", async () => {
    const originalFetch = globalThis.fetch;
    let requestUrl: URL | undefined;
    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = async (input, init) => {
      requestUrl = new URL(String(input));
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), { status: 200 });
    };
    try {
      const channel = { id: "ding", name: "DingTalk", kind: "dingtalk" as const, enabled: true,
        config: { accessToken: "token", secret: "SECsecret" } };
      const result = await deliverHttp(channel, job, 100);
      assert.equal(result.statusCode, 200);
      assert.equal(requestUrl?.searchParams.get("access_token"), "token");
      const timestamp = requestUrl?.searchParams.get("timestamp") ?? "";
      const expected = createHmac("sha256", channel.config.secret)
        .update(`${timestamp}\n${channel.config.secret}`, "utf8").digest("base64");
      assert.equal(requestUrl?.searchParams.get("sign"), expected);
      assert.deepEqual(requestBody, { msgtype: "markdown", markdown: { title: job.notification.title, text: job.notification.body } });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects DingTalk business errors even when HTTP succeeds", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ errcode: 310000, errmsg: "keywords not in content" }), { status: 200 });
    try {
      const channel = { id: "ding", name: "DingTalk", kind: "dingtalk" as const, enabled: true,
        config: { accessToken: "token", secret: "SECsecret" } };
      await assert.rejects(() => deliverHttp(channel, job, 100), /errcode 310000/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
