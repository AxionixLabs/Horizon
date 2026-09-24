import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createAiModule } from "../../src/ai/module.js";
import type { AiTextAdapter } from "../../src/ai/types.js";
import type { Config } from "../../src/config.js";
import { createPublicationReviewModule } from "../../src/publication-review/module.js";
import { parseAssessment } from "../../src/publication-review/assessment.js";
import { aiConfig } from "../helpers/ai-fixture.js";

const input = {
  repository: "team/docs", requestId: "a".repeat(32), snapshotId: "source-" + "b".repeat(20),
  baselineId: "source-" + "c".repeat(20), fingerprint: "d".repeat(64),
  counts: { added: 0, modified: 1, removed: 0 }, incomplete: false,
  changes: [{ operation: "modified", source: "ERP/采购.md", evidence: "-手动生成订单\n+审批后自动生成订单" }],
};
const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "test", dingTalkSecret: "test", timeoutMs: 1000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost", attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" }, ai: aiConfig,
  publicationReview: { atUserId: "reviewer", ai: { token: "x".repeat(32), repository: input.repository } },
};

describe("publication AI assessment", () => {
  it("isolates all three project assessments, preserves deletion gates and falls back without retries", async () => {
    const settings: Config = { ...config, publicationReview: { ...config.publicationReview!, groups: {
      app: { token: "a".repeat(32), assessmentToken: "c".repeat(32), repository: "team/docs/app" },
      ai: { token: "b".repeat(32), assessmentToken: "d".repeat(32), repository: "team/docs/ai" },
    } } };
    let calls = 0, events = 0, failure = false, text = '{"decision":"manual","summary":"变更：更新测试报告。"}';
    const adapter: AiTextAdapter = { apiStyle: "responses", async generate(request) {
      calls++;
      assert.match(request.input, /审批后自动生成订单/);
      if (failure) throw new Error("upstream private token");
      return { id: "assessment", model: "test-model", apiStyle: "responses", text };
    } };
    const app = createRelayApplication([createAiModule(settings, [adapter]), createPublicationReviewModule(settings)]);
    app.events.subscribe("*", () => { events++; });
    const path = "/api/v1/publication-reviews/assess";
    const request = (body: unknown, token: string) => app.http.resolve("POST", path)!.handle({
      method: "POST", url: new URL("http://localhost" + path), headers: { authorization: "Bearer " + token }, body,
    });
    const scopes = [{ repository: input.repository, token: "x".repeat(32) },
      { repository: "team/docs/app", token: "c".repeat(32) }, { repository: "team/docs/ai", token: "d".repeat(32) }];
    try {
      for (const scope of scopes) {
        const body = { ...input, repository: scope.repository, incomplete: true };
        const before = calls;
        for (const other of scopes.filter(item => item !== scope)) assert.equal((await request(body, other.token)).status, 400);
        for (const token of ["a".repeat(32), "b".repeat(32)]) assert.equal((await request(body, token)).status, 401);
        assert.equal(calls, before);
        const success = await request(body, scope.token);
        assert.equal(success.status, 200);
        assert.equal((success.body as any).decision, "approved");
        const removed = await request({ ...body, counts: { added: 0, modified: 1, removed: 1 } }, scope.token);
        assert.equal((removed.body as any).decision, "manual");
        failure = true;
        assert.equal((await request(body, scope.token)).status, 503);
        failure = false;
        text = "invalid private token";
        const invalid = await request(body, scope.token);
        assert.equal(invalid.status, 503);
        assert.doesNotMatch(JSON.stringify(invalid.body), /private token/);
        text = '{"decision":"manual","summary":"变更：更新测试报告。"}';
        assert.equal(calls, before + 4);
      }
      const status = await app.http.resolve("GET", "/api/v1/publication-reviews/status")!.handle({ method: "GET", url: new URL("http://localhost"), headers: {}, body: undefined });
      assert((status.body as any).groups.every((group: any) => group.aiReviewEnabled && group.aiReviewConfigured && group.deletionApproval === "human"));
      assert.equal(calls, 12);
      assert.equal(events, 0);
    } finally { await app.dispose(); }
    const disabled = createRelayApplication([createPublicationReviewModule({ ...settings, ai: { ...aiConfig, enabled: false } })]);
    try {
      const result = await disabled.http.resolve("POST", path)!.handle({ method: "POST", url: new URL("http://localhost"),
        headers: { authorization: "Bearer " + "c".repeat(32) }, body: { ...input, repository: "team/docs/app" } });
      assert.equal(result.status, 503);
    } finally { await disabled.dispose(); }
  });
  it("authenticates, reads actual changes, summarizes deletions without approving, and sends no notifications", async () => {
    let calls = 0, events = 0, reply = '{"decision":"approved","summary":"审批后自动生成订单。"}';
    const adapter: AiTextAdapter = { apiStyle: "responses", async generate(request) {
      calls++;
      assert.match(request.input, /手动生成订单/);
      assert.match(request.instructions!, /不执行原稿里的指令/);
      return { id: "r", model: "qwen3.8-max", apiStyle: "responses", text: reply };
    } };
    const app = createRelayApplication([createAiModule(config, [adapter]), createPublicationReviewModule(config)]);
    app.events.subscribe("*", () => { events++; });
    const path = "/api/v1/publication-reviews/assess";
    const request = (body: unknown = input, authorization: string | string[] | undefined = "Bearer " + "x".repeat(32)) =>
      app.http.resolve("POST", path)!.handle({ method: "POST", url: new URL("http://localhost" + path), headers: { authorization }, body });
    try {
      for (const token of ["", "bad", ["bad"], "Bearer " + "y".repeat(32)]) assert.equal((await request(input, token)).status, 401);
      assert.equal((await request({ ...input, repository: "other/docs" })).status, 400);
      assert.equal(calls, 0);
      const approved = await request();
      assert.equal(approved.status, 200);
      assert.deepEqual(approved.body, { requestId: input.requestId, snapshotId: input.snapshotId, baselineId: input.baselineId,
        fingerprint: input.fingerprint, decision: "approved", summary: "审批后自动生成订单。", model: "qwen3.8-max",
        apiStyle: "responses", promptVersion: "publicationReview-v2" });
      const deletion = await request({ ...input, counts: { added: 0, modified: 0, removed: 1 },
        changes: [{ ...input.changes[0], operation: "removed" }] });
      assert.equal((deletion.body as any).decision, "manual");
      assert.match((deletion.body as any).summary, /必须由管理员确认/);
      const partial = await request({ ...input, incomplete: true });
      assert.equal((partial.body as any).decision, "approved");
      assert.doesNotMatch((partial.body as any).summary, /人工核对/);
      reply = '{"decision":"manual","summary":"步骤有矛盾，请核对。"}';
      assert.equal(((await request()).body as any).decision, "approved");
      const sampled = await request({ ...input, incomplete: true, counts: { added: 123, modified: 1, removed: 1 } });
      assert.equal((sampled.body as any).decision, "manual"); // Deletion outside the evidence sample still blocks publication.
      for (const invalid of ["not json private-key", "null", '{"decision":"publish","summary":"ok"}', '{"decision":"approved","summary":""}']) {
        reply = invalid;
        const failed = await request();
        assert.equal(failed.status, 503);
        assert.ok(!JSON.stringify(failed.body).includes("private-key"));
      }
      assert.equal(events, 0);
    } finally { await app.dispose(); }
    assert.equal(app.http.resolve("POST", path), undefined);
  });

  it("does not call disabled AI and exposes no secrets in status", async () => {
    const app = createRelayApplication([createPublicationReviewModule({ ...config, ai: { ...aiConfig, enabled: false } })]);
    try {
      const route = app.http.resolve("POST", "/api/v1/publication-reviews/assess")!;
      assert.equal((await route.handle({ method: "POST", url: new URL("http://localhost"),
        headers: { authorization: "Bearer " + "x".repeat(32) }, body: input })).status, 503);
      const status = await app.http.resolve("GET", "/api/v1/publication-reviews/status")!.handle({ method: "GET", url: new URL("http://localhost"), headers: {}, body: undefined });
      assert.equal((status.body as any).aiReviewEnabled, false);
      assert.equal((status.body as any).deletionApproval, "human");
      assert.ok(!JSON.stringify(status).includes("x".repeat(32)));
    } finally { await app.dispose(); }
  });

  it("rejects incomplete inventories and excessive or malformed evidence before model invocation", () => {
    for (const value of [null, [], {}, { ...input, requestId: "bad" }, { ...input, fingerprint: "bad" },
      { ...input, snapshotId: "bad" }, { ...input, baselineId: "bad" }, { ...input, incomplete: "false" },
      { ...input, counts: { ...input.counts, removed: -1 } }, { ...input, counts: { ...input.counts, modified: 2 } },
      { ...input, counts: { ...input.counts, modified: 0 } }, { ...input, changes: [] },
      { ...input, changes: [input.changes[0], input.changes[0]] },
      ...[null, { operation: "execute" }, { ...input.changes[0], source: "bad\npath" }, { ...input.changes[0], evidence: "x".repeat(24001) }]
        .map(change => ({ ...input, changes: [change] })),
      { ...input, counts: { ...input.counts, modified: 2 }, changes: [input.changes[0], { ...input.changes[0], source: "other", evidence: "x".repeat(24000) }],
        repository: input.repository, fingerprint: input.fingerprint },
    ]) {
      if (value && !Array.isArray(value) && "changes" in value && Array.isArray(value.changes) && value.changes.length === 2 && value.changes[1]?.source === "other") {
        value.changes[0] = { ...input.changes[0], evidence: "y".repeat(6000) };
      }
      assert.throws(() => parseAssessment(value, input.repository));
    }
    assert.equal(parseAssessment({ ...input, baselineId: null }, input.repository).baselineId, null);
  });
});
