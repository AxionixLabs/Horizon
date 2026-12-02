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
import { hash } from "../../src/workflows/validation.js";

async function harness(model: WorkModel = async request => draftModelResult(request), prompt = async () => "根据当天真实进度，简短起草内容及阶段性产物。") {
  const tasks = new InMemoryReleaseTestingRepository(), repository = new InMemoryWorkflowRepository(), facts = new PersonalTaskFacts(tasks);
  const seed = await seedPersonalActivity(tasks); let granted = true, principal = structuredClone(draftUser);
  const service = new OvertimeDraftService(facts, repository, async id => id === draftUser.id && granted ? principal : undefined, model, { timeoutMs: 1000 }, async () => true, prompt);
  return { tasks, repository, facts, service, ...seed, revoke: () => { granted = false; }, bind: (userId: string) => { principal = { ...principal, personnelUserId: userId }; } };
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
    const facts = await h.facts.read(draftUser, day.from, day.until); assert.equal(facts.length, 3);
    assert(facts.every(fact => fact.actorId === draftUser.id));
    assert.throws(() => draftDay("2026-02-30"));
  } finally { await h.service.close(); }
});
it("reuses the request without regenerating but hides a completed draft after its source is deleted", async () => {
  let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
  try {
    const input = { date: "2026-12-01", requestId: randomUUID() };
    const submitted = await h.service.submit(draftUser, input); assert.equal((await finished(h, submitted.id)).status, "succeeded");
    const result = await h.service.get(draftUser, submitted.id); assert.match(result.draft!.content, /80%/); assert.equal(result.sources[0]!.id, h.evidence.id);
    assert.equal((await h.tasks.findCandidate(h.task.id))!.updatedAt, h.task.updatedAt);
    await h.tasks.deleteCandidate(h.task.id);
    const reused = await h.service.submit(draftUser, input);
    assert.equal(reused.id, submitted.id); assert.equal(reused.status, "failed"); assert.equal(reused.draft, undefined); assert.deepEqual(reused.sources, []); assert.equal(calls, 1);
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

it("keeps same-name tasks and platforms distinct and marks the latest change instead of the highest percentage", async () => {
  const h = await harness();
  try {
    const other = await seedPersonalActivity(h.tasks);
    const android = h.evidence.activity!;
    assert(android.type === "progress");
    const completionId = randomUUID(), advanceId = randomUUID(), iosId = randomUUID();
    await h.tasks.appendEvidence({ ...h.evidence, id: completionId, createdAt: "2026-12-01T12:00:00.000Z",
      activity: { ...android, after: { ...android.after, status: "completed", percent: 100 } } });
    await h.tasks.appendEvidence({ ...h.evidence, id: advanceId, createdAt: "2026-12-01T13:00:00.000Z",
      activity: { ...android, type: "advance", after: { ...android.after, stage: "pre-release-running", stageLabel: "预发环境", percent: 0 } } });
    await h.tasks.appendEvidence({ ...h.evidence, id: iosId, targetId: h.task.linkedTargets[1]!, createdAt: "2026-12-01T11:00:00.000Z",
      activity: { ...android, platform: "ios", platformLabel: "iOS", after: { ...android.after, percent: 30 } } });
    const day = draftDay("2026-12-01"), facts = await h.facts.read(draftUser, day.from, day.until);
    assert.equal(new Set(facts.map(fact => fact.data.taskTitle)).size, 1);
    assert.equal(new Set(facts.map(fact => fact.data.projectName)).size, 2);
    assert.deepEqual(new Set(facts.filter(fact => fact.data.isLatestForPlatform).map(fact => fact.id)), new Set([advanceId, iosId, other.evidence.id]));
    const submitted = await h.service.submit(draftUser, { date: day.date, requestId: randomUUID() });
    assert.equal((await finished(h, submitted.id)).status, "succeeded");
    const view = await h.service.get(draftUser, submitted.id);
    assert.equal(new Set(view.sources.map(source => source.project)).size, 2);
    const snapshot = (await h.repository.get(submitted.id))!.snapshot!;
    assert.equal(snapshot.facts.find(fact => fact.id === completionId)!.data.isLatestForPlatform, false);
    assert.equal(snapshot.facts.find(fact => fact.id === advanceId)!.data.isLatestForPlatform, true);
  } finally { await h.service.close(); }
});

it("does not retrospectively attribute delegated, unbound or legacy operations after joining a task", async () => {
  const h = await harness();
  try {
    for (const attribution of [undefined, null, { personnelId: h.person.id, userId: "another-person", participation: "owner" as const }]) {
      for (let i = 0; i < 20; i++) await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(),
        activity: { ...h.evidence.activity!, workAttribution: attribution } });
    }
    const day = draftDay("2026-12-01"), facts = await h.facts.read(draftUser, day.from, day.until);
    assert.deepEqual(facts.map(fact => fact.id), [h.evidence.id]);
  } finally { await h.service.close(); }
});

it("invalidates completed drafts when a new same-day progress record replaces their latest state", async () => {
  let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
  try {
    const input = { date: "2026-12-01", requestId: randomUUID() }, submitted = await h.service.submit(draftUser, input);
    assert.equal((await finished(h, submitted.id)).status, "succeeded");
    const activity = h.evidence.activity!; assert(activity.type === "progress");
    await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), createdAt: "2026-12-01T12:00:00.000Z",
      activity: { ...activity, after: { ...activity.after, status: "paused", blockers: ["等待修复"] } } });
    const stale = await h.service.submit(draftUser, input);
    assert.equal(stale.status, "failed"); assert.equal(stale.draft, undefined); assert.equal(calls, 1);
  } finally { await h.service.close(); }
});

it("rechecks completed previews and retries after assignment, identity or task context changes", async () => {
  for (const change of ["assignment", "disabled", "identity", "title", "project"] as const) {
    let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
    try {
      const input = { date: "2026-12-01", requestId: randomUUID() }, submitted = await h.service.submit(draftUser, input);
      assert.equal((await finished(h, submitted.id)).status, "succeeded");
      if (change === "assignment") await h.tasks.saveCandidate({ ...h.task, assignees: { ownerId: "another-person", supportIds: [], relatedIds: [h.person.id] } });
      if (change === "disabled") await h.tasks.savePersonnel([{ ...h.person, enabled: false }]);
      if (change === "identity") {
        const other = await seedPersonalActivity(h.tasks, "another-account");
        await h.tasks.saveCandidate({ ...h.task, assignees: { ...h.task.assignees!, supportIds: [other.person.id] } });
        h.bind(other.person.userId);
      }
      if (change === "title") await h.tasks.saveCandidate({ ...h.task, title: "替换后的任务内容" });
      if (change === "project") await h.tasks.saveCandidate({ ...h.task, projectId: "another-project" });
      for (const view of [await h.service.get(draftUser, submitted.id), await h.service.submit(draftUser, input)]) {
        assert.equal(view.status, "failed", change); assert.equal(view.draft, undefined); assert.deepEqual(view.sources, []);
        assert.match(view.message!, /归属已变化/);
      }
      assert.equal(calls, 1); assert.equal((await h.repository.get(submitted.id))!.status, "succeeded", "the original audit snapshot remains intact");
    } finally { await h.service.close(); }
  }
});

it("pins the submitting personnel identity so a queued draft cannot switch to another person", async () => {
  let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
  try {
    h.service.kick = () => {};
    const other = await seedPersonalActivity(h.tasks, "another-account");
    await h.tasks.saveCandidate({ ...h.task, assignees: { ...h.task.assignees!, supportIds: [other.person.id] } });
    await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), activity: { ...h.evidence.activity!,
      workAttribution: { personnelId: other.person.id, userId: other.person.userId, participation: "support" } } });
    const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() });
    h.bind(other.person.userId);
    await h.service.workflow.runNext();
    const view = await h.service.get(draftUser, submitted.id);
    assert.equal(view.status, "failed"); assert.match(view.message!, /归属已变化/); assert.equal(calls, 0);
  } finally { await h.service.close(); }
});

it("freezes configured writing guidance per request while future requests use the saved prompt", async () => {
  let prompt = "口径甲：重点写当前进展";
  const instructions: string[] = [];
  const h = await harness(async request => {
    instructions.push(request.instructions ?? "");
    assert.equal("writingPrompt" in JSON.parse(request.input).input, false);
    assert.match(request.instructions ?? "", /不能编造/);
    return draftModelResult(request);
  }, async () => prompt);
  try {
    const input = { date: "2026-12-01", requestId: randomUUID() };
    const first = await h.service.submit(draftUser, input);
    prompt = "口径乙：简短列出阶段性产物";
    assert.equal((await finished(h, first.id)).status, "succeeded");
    assert.match(instructions[0]!, /口径甲/); assert.doesNotMatch(instructions[0]!, /口径乙/);
    assert.equal((await h.repository.get(first.id))!.input.writingPrompt, "口径甲：重点写当前进展");
    await h.service.submit(draftUser, input); assert.equal(instructions.length, 1);
    const second = await h.service.submit(draftUser, { ...input, requestId: randomUUID() });
    assert.equal((await finished(h, second.id)).status, "succeeded"); assert.match(instructions[1]!, /口径乙/);
    prompt = "";
    await assert.rejects(h.service.submit(draftUser, { ...input, requestId: randomUUID() }), /prompt_missing/);
  } finally { await h.service.close(); }
});

it("binds personal sources to owner/support IDs and filters delegated changes before applying the limit", async () => {
  const h = await harness();
  try {
    const support = await seedPersonalActivity(h.tasks), foreign = await seedPersonalActivity(h.tasks, "another-account");
    await h.tasks.saveCandidate({ ...support.task, assignees: { ownerId: foreign.person.id, supportIds: [h.person.id], relatedIds: [] } });
    await h.tasks.saveCandidate({ ...foreign.task, assignees: { ownerId: foreign.person.id, supportIds: [], relatedIds: [h.person.id] } });
    // An administrator's many unrelated edits must neither enter the model nor exhaust the source limit.
    for (let i = 0; i < 70; i++) await h.tasks.appendEvidence({ ...foreign.evidence, id: randomUUID(),
      activity: { ...foreign.evidence.activity!, actor: { id: draftUser.id, name: draftUser.displayName! } } });
    const legacy = await seedPersonalActivity(h.tasks);
    await h.tasks.saveCandidate({ ...legacy.task, assignees: undefined }); // Matching display name alone is insufficient.
    await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), activity: { ...h.evidence.activity!, actor: { id: "someone-else", name: draftUser.displayName! } } });
    const day = draftDay("2026-12-01");
    for (const roles of [["member"], ["admin"], ["super_admin"]]) {
      const principal = { ...draftUser, roles };
      const facts = await h.facts.read(principal, day.from, day.until);
      assert.deepEqual(new Set(facts.map(fact => fact.data.taskId)), new Set([h.task.id, support.task.id]));
      assert.deepEqual(new Set(facts.map(fact => fact.data.participation)), new Set(["owner"]), "past ownership is not rewritten by a later support assignment");
      assert(facts.every(fact => fact.actorId === draftUser.id && fact.data.personnelId === h.person.id));
    }
    await assert.rejects(h.facts.read({ ...draftUser, personnelUserId: undefined }, day.from, day.until), /personnel_unbound/);
    await h.tasks.savePersonnel((await h.tasks.listPersonnel()).map(person => person.id === h.person.id ? { ...person, enabled: false } : person));
    await assert.rejects(h.facts.read(draftUser, day.from, day.until), /personnel_unbound/);
  } finally { await h.service.close(); }
});

it("rejects ambiguous personnel identity instead of matching a name or using administrator scope", async () => {
  const h = await harness();
  try {
    await h.tasks.savePersonnel([h.person, { ...h.person, id: randomUUID() }]);
    await assert.rejects(h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() }), /personnel_unbound/);
  } finally { await h.service.close(); }
});

it("discards a late draft after its source task is reassigned", async () => {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  const h = await harness(async request => { entered(); await gate; return draftModelResult(request); });
  try {
    const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() }); await started;
    await h.tasks.saveCandidate({ ...h.task, assignees: { ownerId: "another-person", supportIds: [], relatedIds: [h.person.id] } });
    release(); assert.equal((await finished(h, submitted.id)).status, "failed");
    const result = await h.service.get(draftUser, submitted.id); assert.equal(result.draft, undefined); assert.match(result.message!, /归属已变化/);
  } finally { release(); await h.service.close(); }
});

it("does not reuse drafts generated before personal task binding was enforced", async () => {
  let calls = 0; const h = await harness(async request => { calls++; return draftModelResult(request); });
  try {
    const requestId = randomUUID(), date = "2026-12-01";
    const legacy = workRun({ owner: { kind: "user", id: draftUser.id }, workflowId: "overtime.draft", workflowVersion: "1", input: { date },
      scope: { subjectIds: [draftUser.id], projectIds: [h.task.projectId], from: draftDay(date).from, until: draftDay(date).until },
      permissions: [...draftUser.permissions], keyHash: hash(`overtime:${requestId}`), status: "succeeded",
      artifact: { content: { content: "旧规则混杂内容", outcome: "旧规则产物" }, evidenceIds: [h.evidence.id], actions: [], hash: "legacy" } });
    await h.repository.create(legacy, 50);
    const old = await h.service.submit(draftUser, { date, requestId });
    assert.equal(old.status, "failed"); assert.equal(old.draft, undefined); assert.equal(old.sources.length, 0); assert.match(old.message!, /重新起草/);
    assert.equal(calls, 0);
    for (const workflowVersion of ["2", "3"]) {
      const oldBinding = { ...legacy, id: randomUUID(), workflowVersion, keyHash: hash(`overtime:${randomUUID()}`) };
      await h.repository.create(oldBinding, 50);
      assert.equal((await h.service.get(draftUser, oldBinding.id)).draft, undefined);
    }
    const fresh = await h.service.submit(draftUser, { date, requestId: randomUUID() });
    assert.equal((await finished(h, fresh.id)).status, "succeeded"); assert.equal(calls, 1);
  } finally { await h.service.close(); }
});

it("discards late generation after source changes and never replays the model call", async () => {
  let entered!: () => void, release!: () => void, calls = 0;
  const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
  const h = await harness(async request => { calls++; entered(); await gate; return draftModelResult(request); });
  try {
    const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() }); await started;
    const activity = h.evidence.activity!; assert(activity.type === "progress");
    await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), createdAt: "2026-12-01T12:00:00.000Z",
      activity: { ...activity, after: { ...activity.after, percent: 40 } } });
    release(); assert.equal((await finished(h, submitted.id)).status, "failed");
    const view = await h.service.get(draftUser, submitted.id);
    assert.equal(view.draft, undefined); assert.deepEqual(view.sources, []); assert.match(view.message!, /记录已更新/);
    h.service.kick(); assert.equal(calls, 1);
  } finally { release(); await h.service.close(); }
});

it("invalidates previews for removed or redefined platforms and distinguishes equal-time records without guessing", async () => {
  for (const change of ["unlinked", "removed", "platform", "same-time", "another-day"] as const) {
    const h = await harness();
    try {
      const submitted = await h.service.submit(draftUser, { date: "2026-12-01", requestId: randomUUID() });
      assert.equal((await finished(h, submitted.id)).status, "succeeded");
      if (change === "unlinked") await h.tasks.saveCandidate({ ...h.task, linkedTargets: [] });
      if (change === "removed") await h.tasks.saveTargets((await h.tasks.listTargets()).filter(target => target.id !== h.evidence.targetId));
      if (change === "platform") await h.tasks.saveTargets((await h.tasks.listTargets()).map(target => target.id === h.evidence.targetId ? { ...target, platform: "windows" } : target));
      if (change === "same-time" || change === "another-day") {
        await h.tasks.appendEvidence({ ...h.evidence, id: randomUUID(), createdAt: change === "same-time" ? h.evidence.createdAt : "2026-12-02T12:00:00.000Z" });
      }
      const view = await h.service.get(draftUser, submitted.id);
      assert.equal(view.status, change === "another-day" ? "succeeded" : "failed", change);
      if (change === "same-time") {
        const day = draftDay("2026-12-01"), facts = await h.facts.read(draftUser, day.from, day.until);
        assert.equal(facts.length, 2); assert(facts.every(fact => fact.data.isLatestForPlatform));
      }
    } finally { await h.service.close(); }
  }
});
