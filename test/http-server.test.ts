import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { createHttpServer } from "../src/http-server.js";
import { sign } from "../src/notification.js";
import { MemoryQueue, MemoryRepository } from "./fakes.js";

describe("webhook HTTP API", () => {
  it("authenticates and accepts a notification", async () => {
    const repository = new MemoryRepository();
    const queue = new MemoryQueue();
    const webhook = { id: "00000000-0000-4000-8000-000000000001", name: "test", key: "ci", secret: "secret",
      enabled: true, channelIds: ["00000000-0000-4000-8000-000000000002"], eventAllowlist: [] };
    repository.webhooks.set(webhook.id, webhook);
    const server = createHttpServer(repository, queue, { env: "test", host: "127.0.0.1", port: 0,
      databaseUrl: "unused", redisUrl: "unused", adminApiKey: "admin", webhookMaxAgeSeconds: 300,
      workerConcurrency: 1, deliveryTimeoutMs: 100, maxAttempts: 3, retryBaseMs: 10 });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address === "object");
    const body = Buffer.from(JSON.stringify({ title: "Deploy", body: "Done" }));
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const response = await fetch(`http://127.0.0.1:${address.port}/v1/webhooks/ci`, { method: "POST", body,
      headers: { "content-type": "application/json", "x-relay-timestamp": timestamp,
        "x-relay-signature": sign(webhook.secret, timestamp, body) } });
    assert.equal(response.status, 202);
    assert.equal(queue.jobs.length, 1);
    server.close();
    await once(server, "close");
  });
});
