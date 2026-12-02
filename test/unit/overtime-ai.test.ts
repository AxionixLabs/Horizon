import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { InMemoryWorkflowRepository } from "../../src/workflows/repository.js";
import { PersonalTaskFacts } from "../../src/work-facts/task-activity.js";
import { OvertimeDraftService } from "../../src/overtime/draft-service.js";
import { draftDay } from "../../src/overtime/draft-workflow.js";
import { draftModelResult, draftUser, seedPersonalActivity } from "../helpers/overtime-ai-fixture.js";
import type { WorkModel } from "../../src/workflows/types.js";
import { workRun } from "../helpers/workflow-repository-contract.js";

async function harness(model: WorkModel = async request => draftModelResult(request)) {
  const tasks = new InMemoryReleaseTestingRepository(), repository = new InMemoryWorkflowRepository(), facts = new PersonalTaskFacts(tasks);
  const seed = await seedPersonalActivity(tasks); let granted = true;
  const service = new OvertimeDraftService(facts, repository, async id => id === draftUser.id && granted ? draftUser : undefined, model, { timeoutMs: 1000 });
  return { tasks, repository, facts, service, ...seed, revoke: () => { granted = false; } };
}
async function finished(h: Awaited<ReturnType<typeof harness>>, id: string) {
  for (let i = 0; i < 150; i++) { const run = await h.repository.get(id); if (run && ["succeeded", "failed", "needs-review", "cancelled"].includes(run.status)) return run; await delay(5); }
  throw new Error("fixture did not settle");
}
it("reads bounded personal progress by immutable actor ID and Shanghai calendar boundaries", async () => {
  const h = await harness();
  try {
    const day = draftDay("2026-12-01"); assert.equal(day.from, "2026-11-30T16:00:00.000Z"); assert.equal(day.until, "2026-12-01T16:00:00.000Z");
    await seedPersonalActivity(h.tasks, "same-name-other-account");
    for (const at of ["2026-11-30T15:59:59.999Z", "2026-11-30T16:00:00.000Z", "2026-12-01T15:59:59.999Z", "2026-12-01T16:00:00.000Z"]) await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), createdAt: at });
    await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), activity: { type: "title", actor: { id: draftUser.id, name: "同名人员" }, before: "旧", after: "新" } });
    await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), activity: { ...h.evidence.activity!, actor: { name: "同名人员" } } });
    const facts = await h.facts.read(draftUser.id, day.from, day.until); assert.equal(facts.length, 3);
    assert(facts.every(fact => fact.actorId === draftUser.id));
    assert.throws(() => draftDay("2026-02-30"));
  } finally { await h.service.close(); }
});
it("generates only a cited draft and reuses a request even after underlying task changes", async () => {
  let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
  try {
    const input = { date: "2026-12-01", requestId: randomUUID() };
    const submitted = await h.service.submit(draftUser, input); assert.equal((await finished(h, submitted.id)).status, "succeeded");
    const result = await h.service.get(draftUser, submitted.id); assert.match(result.draft!.content, /80%/); assert.equal(result.sources[0]!.id, h.evidence.id);
    assert.equal((await h.tasks.findCandidate(h.task.id))!.updatedAt, h.task.updatedAt);
    await h.tasks.deleteCandidate(h.task.id);
    assert.equal((await h.service.submit(draftUser, input)).id, submitted.id); assert.equal(calls, 1);
    await assert.rejects(h.service.submit(draftUser, { ...input, date: "2026-12-02" }), /idempotency_conflict/);
    await assert.rejects(h.service.get({ kind: "user", id: "other" }, submitted.id), /access_denied/);
  } finally { await h.service.close(); }
});
it("does not call AI for missing facts, caller-chosen identities or excessive source records", async () => {
  let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
  try {
    await assert.rejects(h.service.submit(draftUser, { date: "2026-12-02", requestId: randomUUID() }), /no_work_facts/);
    await assert.rejects(h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID(), personId: "other" }), /invalid_input/);
    for (let i = 0; i < 50; i++) await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID() });
    await assert.rejects(h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() }), /too_many_facts/);
    assert.equal(calls, 0);
  } finally { await h.service.close(); }
});
it("rejects missing citations, oversized content and invented evidence", async () => {
  for (const change of [ { evidenceIds: [] }, { evidenceIds: ["invented"] }, { content: { content: "x".repeat(2001), outcome: "y" } } ]) {
    const h = await harness(async request => { const result = draftModelResult(request); return { ...result, text: JSON.stringify({ ...JSON.parse(result.text), ...change }) }; });
    try { const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() });
      assert.equal((await finished(h, submitted.id)).status, "failed"); assert.equal((await h.service.get(draftUser, submitted.id)).draft, undefined);
    } finally { await h.service.close(); }
  }
});
it("rechecks revoked permissions and never exposes a late model result", async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const h = await harness(async request => { entered(); await gate; return draftModelResult(request); });
  try {
    const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() }); await started;
    h.revoke(); release(); assert.equal((await finished(h, submitted.id)).status, "failed");
    await assert.rejects(h.service.get(draftUser, submitted.id), /access_denied/);
  } finally { release(); await h.service.close(); }
});
it("cancels a running draft without accepting or replaying its late result", async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }); let calls = 0;
  const h = await harness(async request => { calls++; entered(); await gate; return draftModelResult(request); });
  try {
    const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() }); await started;
    const current = await h.service.get(draftUser, submitted.id); await h.service.cancel(draftUser, current.id, current.revision); release();
    assert.equal((await finished(h, submitted.id)).status, "cancelled"); h.service.kick(); assert.equal(calls, 1);
  } finally { release(); await h.service.close(); }
});
it("leaves other workflow hosts' queued requests untouched", async () => {
  const h = await harness();
  try {
    const foreign = workRun({ createdAt: "2026-01-01T00:00:00.000Z", workflowId: "weekly.summary" });
    await h.repository.create(foreign, 50);
    const own = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() });
    assert.equal((await finished(h, own.id)).status, "succeeded");
    assert.equal((await h.repository.get(foreign.id))!.status, "queued");
  } finally { await h.service.close(); }
});
