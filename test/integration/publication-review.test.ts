import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { describe, it } from "node:test";
import { createDefaultRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { createRelayServer } from "../../src/server.js";
import { reviewPayload } from "../helpers/publication-review-fixture.js";

const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "astra-token", dingTalkSecret: "astra-secret", timeoutMs: 1000,
  dingTalkApp: { accessToken: "other-token", secret: "other-secret" }, publicationReview: { atUserId: "reviewer-123" },
  notificationQueue: { driver: "inline", name: "test-review", redisUrl: "redis://127.0.0.1:6379", attempts: 2, backoffMs: 10, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://relayhub:relayhub@127.0.0.1:5432/relayhub" },
};

function request(url: string, body?: unknown): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" } }, incoming => {
      const chunks: Buffer[] = [];
      incoming.on("data", chunk => chunks.push(Buffer.from(chunk)));
      incoming.on("end", () => resolve({ status: incoming.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    outgoing.on("error", reject);
    outgoing.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function fixture(settings = config) {
  const app = createDefaultRelayApplication(settings);
  const server = createRelayServer(settings, app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return { app, base: `http://127.0.0.1:${address.port}`, close: async () => {
    server.close(); await once(server, "close"); await app.dispose();
    assert.equal(app.http.resolve("POST", "/api/v1/publication-reviews"), undefined);
  } };
}

describe("publication review notification center", () => {
  it("previews without publishing and delivers two independently deduplicated AstraQA messages", async () => {
    const original = globalThis.fetch;
    const messages: Array<{ url: string; body: any }> = [];
    globalThis.fetch = async (url, init) => {
      messages.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const f = await fixture();
    try {
      const endpoint = f.base + "/api/v1/publication-reviews";
      const status = await request(endpoint + "/status");
      assert.deepEqual(status.body, { enabled: true, channel: "dingtalk", atUserId: "reviewer-123" });
      const preview = await request(endpoint + "/preview", reviewPayload);
      assert.equal(preview.status, 200);
      assert.equal(preview.body.messages.length, 2);
      assert.equal(messages.length, 0);
      assert.deepEqual((await request(f.base + "/api/v1/events?type=publication_review")).body, []);
      const first = await request(endpoint, reviewPayload);
      const retry = await request(endpoint, reviewPayload);
      assert.equal(first.status, 200);
      assert.equal(first.body.type, "publication_review");
      assert.equal(first.body.eventId, retry.body.eventId);
      assert.equal(first.body.queued, false);
      assert.equal(messages.length, 2);
      const mention = messages.find(item => item.body.msgtype === "markdown")!;
      assert.equal(new URL(mention.url).searchParams.get("access_token"), "astra-token");
      assert.deepEqual(mention.body.at, { isAtAll: false, atUserIds: ["reviewer-123"] });
      assert.match(mention.body.markdown.text, /@reviewer-123/);
      const card = messages.find(item => item.body.msgtype === "actionCard")!;
      assert.deepEqual(card.body.actionCard.btns, [{ title: "查看并确认", actionURL: reviewPayload.url }]);
      assert.equal(new URL(card.url).searchParams.get("access_token"), "astra-token");
      assert.equal((await request(f.base + "/api/v1/events?type=publication_review&source=api")).body.length, 1);
      assert.equal((await request(endpoint, { ...reviewPayload, requestId: "bad" })).status, 400);
    } finally { globalThis.fetch = original; await f.close(); }
  });

  it("reports partial failures and retries only the message that was not delivered", async () => {
    const original = globalThis.fetch;
    const attempts: string[] = [];
    let fail = true;
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)); attempts.push(body.msgtype);
      if (body.msgtype === "actionCard" && fail) throw new Error("unavailable");
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const f = await fixture();
    try {
      const endpoint = f.base + "/api/v1/publication-reviews";
      assert.equal((await request(endpoint, reviewPayload)).status, 503);
      fail = false;
      assert.equal((await request(endpoint, reviewPayload)).status, 200);
      assert.equal(attempts.filter(type => type === "markdown").length, 1);
      assert.equal(attempts.filter(type => type === "actionCard").length, 2);
    } finally { globalThis.fetch = original; await f.close(); }
  });

  it("requires an explicitly configured recipient", async () => {
    const f = await fixture({ ...config, publicationReview: undefined });
    try {
      const endpoint = f.base + "/api/v1/publication-reviews";
      assert.equal((await request(endpoint + "/status")).body.atUserId, null);
      assert.equal((await request(endpoint, reviewPayload)).status, 503);
      assert.equal((await request(endpoint + "/preview", reviewPayload)).status, 503);
    } finally { await f.close(); }
  });
});
