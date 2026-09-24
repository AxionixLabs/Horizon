import assert from "node:assert/strict";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { Config } from "../../src/config.js";
import { createNotificationModule } from "../../src/notifications/module.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { createPublicationReviewModule } from "../../src/publication-review/module.js";
import { normalizePublicationReview } from "../../src/publication-review/event.js";
import { notificationTask } from "../helpers/notification-fixture.js";
import { reviewPayload } from "../helpers/publication-review-fixture.js";

const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "test", dingTalkSecret: "test", timeoutMs: 1000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost", attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" },
  publicationReview: { atUserId: "reviewer", ai: { token: "x".repeat(32), repository: reviewPayload.repository } },
};
const identity = { repository: reviewPayload.repository, requestId: reviewPayload.requestId };
const path = "/api/v1/publication-reviews/delivery";

it("separates project delivery scopes and never grants AI approval with a delivery-only token", async () => {
  const settings: Config = { ...config, publicationReview: { ...config.publicationReview!, groups: {
    app: { token: "a".repeat(32), repository: identity.repository + "/app" },
    ai: { token: "b".repeat(32), repository: identity.repository + "/ai" },
  } } };
  const app = createRelayApplication([createPublicationReviewModule(settings)]);
  app.capabilities.register({ name: "notifications.tasks.for-event", access: "read", inputSchema: {}, description: "test", execute: () => [] });
  const request = (route: string, body: unknown, token: string) => app.http.resolve("POST", route)!.handle({
    method: "POST", url: new URL("http://localhost" + route), headers: { authorization: "Bearer " + token }, body,
  });
  try {
    const appIdentity = { ...identity, repository: identity.repository + "/app" };
    assert.equal((await request(path, appIdentity, "a".repeat(32))).status, 200);
    assert.equal((await request(path, appIdentity, "b".repeat(32))).status, 400);
    assert.equal((await request(path, identity, "a".repeat(32))).status, 400);
    assert.equal((await request("/api/v1/publication-reviews/assess", appIdentity, "a".repeat(32))).status, 401);
    const body = { ...reviewPayload, ...appIdentity, group: "app", url: `http://docs.test/app/admin/?review=${identity.requestId}` };
    const preview = await request("/api/v1/publication-reviews/preview", body, "");
    assert.equal(preview.status, 200);
    assert.equal((preview.body as any).channel, "dingtalk");
    assert.equal((preview.body as any).messages[0].atUserIds, undefined);
    assert.equal((await request("/api/v1/publication-reviews/preview", { ...body, repository: identity.repository }, "")).status, 400);
    const legacy = createRelayApplication([createPublicationReviewModule(config)]);
    try {
      const result = await legacy.http.resolve("POST", "/api/v1/publication-reviews/preview")!.handle({
        method: "POST", url: new URL("http://localhost/api/v1/publication-reviews/preview"), headers: {}, body,
      });
      assert.equal(result.status, 503);
    } finally { await legacy.dispose(); }
  } finally { await app.dispose(); }
});

it("queries actual delivery with scoped authentication, supports legacy task IDs and only cancels pending reminders", async () => {
  const repository = new InMemoryNotificationTaskRepository();
  const app = createRelayApplication([createNotificationModule(config, repository), createPublicationReviewModule(config)]);
  const request = (body: unknown = identity, authorization: string | string[] = "Bearer " + "x".repeat(32)) =>
    app.http.resolve("POST", path)!.handle({ method: "POST", url: new URL("http://localhost" + path), headers: { authorization }, body });
  const pending = { ...notificationTask("legacy-uuid"), ruleId: "publication-review-mention", channel: "dingtalk",
    event: normalizePublicationReview(reviewPayload) };
  const approved = { ...pending, id: "approved-uuid", event: normalizePublicationReview({ ...reviewPayload, status: "approved", actor: "admin" }) };
  try {
    for (const token of ["", "Bearer wrong", ["Bearer " + "x".repeat(32)]]) assert.equal((await request(identity, token)).status, 401);
    for (const value of [null, [], {}, { ...identity, repository: "other/repo" }, { ...identity, requestId: "invalid" },
      { ...identity, cancel: "true" }]) assert.equal((await request(value)).status, 400);
    assert.equal(((await request()).body as any).status, "not_found");
    await assert.rejects(app.capabilities.invoke("notifications.tasks.for-event", {}), /eventId/);
    await repository.saveTasks([pending, approved]);
    assert.equal(((await request()).body as any).status, "pending");
    assert.equal(((await request({ ...identity, cancel: true })).body as any).status, "cancelled");
    assert.equal((await repository.findById(approved.id))?.status, "pending");
    assert.equal(((await request({ ...identity, cancel: true })).body as any).status, "cancelled");
    const another = { ...pending, id: "new-review", event: normalizePublicationReview({ ...reviewPayload,
      requestId: "c".repeat(32), url: reviewPayload.url.replace("a".repeat(32), "c".repeat(32)) }) };
    await repository.saveTasks([another]);
    await repository.recordQueueResults([{ taskId: another.id, channel: "dingtalk", status: "queued", recordedAt: new Date().toISOString() }]);
    const body = { ...identity, requestId: "c".repeat(32) };
    assert.deepEqual((await request(body)).body, { eventId: another.event.id, status: "queued" });
    await repository.recordDelivery(another.id, { channel: "dingtalk", status: "sent", sentAt: "2026-09-23T01:00:00Z" }, 1, false);
    assert.deepEqual((await request({ ...body, cancel: true })).body,
      { eventId: another.event.id, status: "sent", sentAt: "2026-09-23T01:00:00Z" });
  } finally { await app.dispose(); }
  assert.equal(app.http.resolve("POST", path), undefined);
  assert.ok(!app.capabilities.list().some(item => item.name === "notifications.tasks.for-event"));
});

it("handles cancellation races without exposing internal errors or affecting another channel", async () => {
  const app = createRelayApplication([createPublicationReviewModule(config)]);
  const pending = { task: { ...notificationTask(), ruleId: "publication-review-mention", channel: "dingtalk",
    event: normalizePublicationReview(reviewPayload) }, status: "queued" };
  let unavailable = false;
  const capability = (name: string, execute: () => unknown) => app.capabilities.register({ name, access: "action", inputSchema: {}, description: name, execute });
  capability("notifications.tasks.for-event", () => { if (unavailable) throw new Error("private credentials"); return [{ ...pending, task: { ...pending.task, channel: "other" } }, pending]; });
  capability("notifications.tasks.cancel", () => { throw new Error("job claimed by worker"); });
  capability("notifications.tasks.get", () => ({ ...pending, status: "processing" }));
  const request = () => app.http.resolve("POST", path)!.handle({ method: "POST", url: new URL("http://localhost" + path),
    headers: { authorization: "Bearer " + "x".repeat(32) }, body: { ...identity, cancel: true } });
  try {
    assert.equal(((await request()).body as any).status, "processing");
    unavailable = true;
    const failure = await request();
    assert.equal(failure.status, 503);
    assert.doesNotMatch(JSON.stringify(failure.body), /private credentials/);
  } finally { await app.dispose(); }
});
