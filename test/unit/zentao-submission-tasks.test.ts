import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import { ZentaoBugSubmissionService } from "../../src/zentao-bugs-events/submission-service.js";
import { currentAttempt, SubmissionTasks, SubmissionRequestConflict } from "../../src/zentao-bugs-events/submission-tasks.js";
import { HttpZentaoBugsClient } from "../../src/zentao-bugs-events/client.js";
import { loadZentaoBugsEventsConfig } from "../../src/zentao-bugs-events/config.js";
import type { LogAnalysisDraft, LogSubmissionRecord } from "../../src/zentao-bugs-events/types.js";

const analysis: LogAnalysisDraft = {
  analysisType: "deterministic", title: "连接失败", pri: 3, severity: 3, summary: "连接失败",
  steps: ["点击连接"], actualResult: "失败", expectedResult: "成功", suspectedCause: "连接异常", confidence: 1,
  applicationAttribution: { observedPids: [], probability: 1, reason: "test", evidence: [], competingCauses: [] },
  routing: { action: "create_bug", threshold: 0.9, reason: "test" }, evidence: [], warnings: [], lineCount: 0,
  redacted: true, truncated: false,
};
const input = { submissionId: "durable", submissionSource: "manual_review", productID: 1, token: "private-token", assignedTo: "qa" };
function record(id = "durable"): LogSubmissionRecord {
  return { submissionId: id, receivedAt: new Date().toISOString(), sha256: "test", source: { productID: 1, severity: 3, pri: 3 }, attachments: [], status: "queued" };
}
async function settle(predicate: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  assert.fail("Expected durable task state was not reached");
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }

describe("durable submission queue", () => {
  it("saves queue/deadline atomically and resumes queued work after restart with an encrypted credential", async () => {
    const repository = new InMemoryLogSubmissionRepository(), key = randomBytes(32);
    let executions = 0;
    const first = new ZentaoBugSubmissionService(repository, { analyze: () => { executions++; return analysis; } }, undefined, undefined, undefined, { key, autoStart: false });
    const submitted = await first.submit(input);
    assert.equal(submitted.status, "queued"); assert.ok(submitted.queueDeadlineAt); assert.ok(submitted.serverNow);
    assert.doesNotMatch(JSON.stringify(await repository.read("durable")), /private-token/);
    assert.doesNotMatch(JSON.stringify(submitted), /payload|private-token|owner/);
    await first.close();
    const second = new ZentaoBugSubmissionService(repository, { analyze: () => { executions++; return analysis; } }, undefined, undefined, undefined, { key });
    try {
      await settle(async () => (await second.read("durable"))?.status === "analyzed");
      const completed = await second.read("durable");
      assert.equal(executions, 1); assert.equal(completed?.attempts?.[0]?.status, "succeeded");
      assert.ok(completed?.startedAt); assert.ok(completed?.completedAt); assert.ok(completed?.executionDeadlineAt);
    } finally { await second.close(); }
  });

  it("never executes a job whose atomic acceptance failed", async () => {
    class Unavailable extends InMemoryLogSubmissionRepository { override async save(): Promise<boolean> { throw new Error("database unavailable"); } }
    const repository = new Unavailable(); let calls = 0;
    const service = new ZentaoBugSubmissionService(repository, { analyze: () => { calls++; return analysis; } });
    try { await assert.rejects(service.submit(input), /database unavailable/); assert.equal(calls, 0); assert.equal(await repository.count(), 0); }
    finally { await service.close(); }
  });

  it("terminates a queued job at its deadline without querying the model", async () => {
    let now = Date.now(), calls = 0;
    const repository = new InMemoryLogSubmissionRepository();
    const service = new ZentaoBugSubmissionService(repository, { analyze: () => { calls++; return analysis; } }, undefined, undefined, undefined,
      { now: () => now, autoStart: false });
    try {
      await service.submit(input); now += 180_000;
      await service.tasks.sweep(); await service.tasks.pump();
      const failed = await service.read("durable");
      assert.equal(failed?.status, "failed"); assert.equal(failed.failure?.code, "QUEUE_TIMEOUT"); assert.equal(calls, 0);
      assert.equal(failed.attempts?.[0]?.failure?.code, "QUEUE_TIMEOUT");
    } finally { await service.close(); }
  });

  for (const code of ["EXECUTION_TIMEOUT", "WORKER_LOST"] as const) {
    it(`fences a late model result after ${code} and preserves an independently retried attempt`, async () => {
      let now = Date.now(); const repository = new InMemoryLogSubmissionRepository(), key = randomBytes(32), old = deferred<LogAnalysisDraft>();
      const first = new ZentaoBugSubmissionService(repository, { analyze: () => old.promise }, undefined, undefined, undefined,
        { key, now: () => now, autoStart: false, executionTimeoutMs: 1000, leaseMs: 100 });
      const second = new ZentaoBugSubmissionService(repository, { analyze: () => analysis }, undefined, undefined, undefined,
        { key, now: () => now, autoStart: false });
      try {
        await first.submit(input); await first.tasks.pump();
        await settle(async () => (await first.read("durable"))?.status === "analyzing");
        now += code === "EXECUTION_TIMEOUT" ? 1000 : 100;
        await second.tasks.sweep(); assert.equal((await second.read("durable"))?.failure?.code, code);
        const requests = await Promise.all(Array.from({ length: 6 }, () => second.retry("durable", { requestId: "retry-1", token: "renewed-token" })));
        assert.equal(requests.filter(request => request?.duplicate === false).length, 1);
        await second.tasks.pump();
        await settle(async () => (await second.read("durable"))?.status === "analyzed");
        old.resolve({ ...analysis, title: "stale result" });
        await new Promise(resolve => setTimeout(resolve, 5));
        const completed = await second.read("durable");
        assert.equal(completed?.analysis?.title, analysis.title); assert.equal(completed.attempts?.length, 2);
        assert.equal(completed.attempts?.[0]?.status, "failed"); assert.equal(completed.attempts?.[1]?.status, "succeeded");
      } finally { old.resolve(analysis); await first.close(); await second.close(); }
    });
  }

  it("arbitrates competing workers with CAS and never resurrects a cancellation", async () => {
    const repository = new InMemoryLogSubmissionRepository(), key = randomBytes(32), work = deferred<Partial<LogSubmissionRecord>>();
    let calls = 0;
    const execute = async () => { calls++; return work.promise; };
    const first = new SubmissionTasks(repository, execute, { key, autoStart: false });
    const second = new SubmissionTasks(repository, execute, { key, autoStart: false });
    try {
      await repository.save(first.prepare(record(), "analyze", { token: "private-token" }));
      await Promise.all([first.pump(), second.pump()]); await settle(async () => calls === 1);
      await second.cancel("durable"); work.resolve({ status: "analyzed" });
      await settle(async () => (await repository.read("durable"))?.status === "failed");
      await first.pump(); assert.equal(calls, 1); assert.equal((await repository.read("durable"))?.failure?.code, "CANCELLED");
    } finally { work.resolve({ status: "analyzed" }); await first.close(); await second.close(); }
  });

  it("recovers a completed external create after a timeout without posting a second BUG", async () => {
    const repository = new InMemoryLogSubmissionRepository(); let posts = 0, lookups = 0, exists = false;
    const client = { bugViewUrl: (id: number) => `https://zentao.example/${id}`, resolveCurrentUser: async () => ({ account: "qa", name: "QA" }),
      resolveProduct: async () => ({ id: 1, name: "Product" }), resolveAssignee: async () => undefined,
      async createBugWithFiles(bug: { steps?: string }) { posts++; assert.match(bug.steps!, /^<!-- RelayHub submission: relayhub-[a-f0-9]{64} -->/); assert.doesNotMatch(bug.steps!, /<p>RelayHub submission:/); throw new Error("timed out"); },
      async findCreatedBug() { lookups++; return exists ? { created: true as const, bugId: 42, attachments: [] } : undefined; } };
    const service = new ZentaoBugSubmissionService(repository, { analyze: () => analysis }, client);
    try {
      await service.submit({ ...input, echo: false });
      await settle(async () => (await service.read("durable"))?.status === "failed");
      assert.equal((await service.read("durable"))?.failure?.code, "CREATION_OUTCOME_UNKNOWN");
      exists = true;
      await service.retry("durable", { requestId: "verify-create", token: "renewed-token" });
      await settle(async () => (await service.read("durable"))?.status === "analyzed");
      const completed = await service.read("durable");
      assert.equal(posts, 1); assert.equal(lookups, 2); assert.equal(completed?.outcome?.action, "create_bug");
      assert.equal(completed?.attempts?.[1]?.operation, "reconcile");
    } finally { await service.close(); }
  });

  it("limits recovery attempts and preserves retry request idempotency after completion", async () => {
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(), { analyze() { throw new Error("failed"); } });
    try {
      await service.submit(input);
      for (let i = 1; i <= 3; i++) {
        await settle(async () => (await service.read("durable"))?.status === "failed");
        await service.retry("durable", { requestId: `retry-${i}`, token: "token" });
      }
      await settle(async () => (await service.read("durable"))?.status === "failed");
      assert.equal((await service.read("durable"))?.failure?.retryable, false);
      assert.equal((await service.retry("durable", { requestId: "retry-3", token: "new-token" }))?.duplicate, true);
      await assert.rejects(service.retry("durable", { requestId: "retry-4", token: "token" }));
      assert.equal((await service.read("durable"))?.attempts?.length, 4);
    } finally { await service.close(); }
  });

  it("retains confirmation idempotency across revisions and rejects a request ID reused for different input", async () => {
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(), { analyze: () => analysis });
    try {
      await service.submit(input); await settle(async () => (await service.read("durable"))?.status === "analyzed");
      const decision = { action: "reanalyze", requestId: "revision-2", analysisRevision: 1, remark: "原始补充" };
      await Promise.all([service.confirm("durable", decision), service.confirm("durable", decision)]);
      await settle(async () => (await service.read("durable"))?.analysisRevision === 2);
      assert.equal((await service.confirm("durable", decision))?.duplicate, true);
      await assert.rejects(service.confirm("durable", { ...decision, remark: "不同补充" }), SubmissionRequestConflict);
      assert.equal((await service.read("durable"))?.attempts?.length, 2);
    } finally { await service.close(); }
  });

  it("marks untracked legacy active work as failed instead of automatically replaying it", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    await repository.save({ ...record(), status: "creating_bug" });
    const tasks = new SubmissionTasks(repository, async () => { throw new Error("must not execute"); }, { autoStart: false });
    try { await tasks.sweep(); assert.equal((await repository.read("durable"))?.failure?.code, "CREATION_OUTCOME_UNKNOWN"); }
    finally { await tasks.close(); }
  });

  it("validates the persistent encryption key and both configured deadlines", () => {
    const env = { ZENTAO_BUGS_URL: "https://zentao.example/api.php/v2/bugs", ZENTAO_BUGS_SUBMISSION_KEY: randomBytes(32).toString("base64") };
    assert.equal(loadZentaoBugsEventsConfig(env)?.submissionKey?.length, 32);
    assert.equal(loadZentaoBugsEventsConfig(env)?.submissionQueueTimeoutMs, 180_000);
    assert.throws(() => loadZentaoBugsEventsConfig({ ...env, ZENTAO_BUGS_SUBMISSION_KEY: "invalid" }), /32-byte/);
    assert.throws(() => loadZentaoBugsEventsConfig({ ...env, ZENTAO_BUGS_QUEUE_TIMEOUT_MS: "0" }), /TIMEOUT/);
    assert.throws(() => loadZentaoBugsEventsConfig({ ...env, ZENTAO_BUGS_EXECUTION_TIMEOUT_MS: "NaN" }), /TIMEOUT/);
  });
});

describe("ZenTao creation reconciliation", () => {
  const key = `relayhub-${"a".repeat(64)}`;
  it("looks up the exact product and submission marker using read-only requests", async () => {
    const calls: string[] = [];
    const client = new HttpZentaoBugsClient({ url: "https://zentao.example/api.php/v2/bugs" }, async (input, init) => {
      const url = new URL(String(input)); calls.push(url.pathname);
      assert.equal((init?.headers as Record<string, string>).token, "private-token");
      assert.equal(init?.method ?? "GET", "GET");
      if (url.pathname.endsWith("/products/1/bugs")) return Response.json({ status: "success", bugs: [{ id: 42 }], pager: { pageTotal: 1 } });
      return Response.json({ id: 42, product: 1, steps: `<!-- RelayHub submission: ${key} -->` });
    });
    assert.equal((await client.findCreatedBug(1, key, "private-token"))?.bugId, 42); assert.equal(calls.length, 2);
  });
  it("keeps missing, ambiguous and unavailable lookups distinct from permission to recreate", async () => {
    for (const mode of ["missing", "unavailable", "ambiguous", "wrong-product"] as const) {
      const client = new HttpZentaoBugsClient({ url: "https://zentao.example/api.php/v2/bugs" }, async input => {
        const url = new URL(String(input));
        if (mode === "unavailable") return new Response(null, { status: 403 });
        if (url.pathname.includes("/products/")) return Response.json({ bugs: mode === "missing" ? [] : [{ id: 42 }, { id: 43 }] });
        return Response.json({ id: Number(url.pathname.split("/").at(-1)), product: mode === "wrong-product" ? 2 : 1,
          steps: `<p>RelayHub submission: ${key}</p>` });
      });
      if (mode === "missing") assert.equal(await client.findCreatedBug(1, key, "token"), undefined);
      else await assert.rejects(client.findCreatedBug(1, key, "token"), /could not be verified/);
    }
  });
});
