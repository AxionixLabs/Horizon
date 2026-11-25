import assert from "node:assert/strict";
import test from "node:test";
import { flowTargets, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { supportsProgressStatus, WORKFLOW_STAGES, type PlatformProgress, type ReleaseCandidate, type ReleaseFlowState, type WorkflowProgress, type WorkflowProgressStatus } from "../../src/release-testing/types.js";
import { aggregatePlatformProgress, workflowAdvanceState } from "../../src/release-testing/workflow.js";

test("real HTTP lifecycle: one, two and three platforms, all completion orders, either signer role and mixed online platforms", async t => {
  const f = await releaseFlowHttp();
  try {
    for (const targets of [flowTargets.slice(0, 1), flowTargets.slice(0, 2), flowTargets]) {
      for (const reverse of [false, true]) await t.test(`${targets.length} platforms / ${reverse ? "reverse" : "forward"} completion and signatures`, async () => {
        const task = await f.create(targets);
        const id = task.id;
        await f.advance(id, 403, "member");
        await f.generate(id, 400);
        await f.advance(id);
        await f.advance(id);
        const order = reverse ? [...targets].reverse() : targets;
        for (const stage of ["test-running", "pre-release-running", "install-running"]) {
          assert.equal((await f.read(id)).currentProgress, stage);
          for (const state of ["in-progress", "blocked", "paused"] as const) {
            await f.update(id, { targetId: order[0], progressStatus: state, blockers: state === "paused" ? ["等待资源"] : [] }, "member");
            await f.advance(id, 400);
          }
          for (const [index, targetId] of order.entries()) {
            const before = await f.read(id);
            const changed = await f.update(id, { targetId, progressStatus: "completed", blockers: [] }, "member");
            for (const other of targets.filter(value => value !== targetId)) assert.deepEqual(changed.targetProgress![other], before.targetProgress![other]);
            if (index < order.length - 1) await f.advance(id, 400);
          }
          await f.advance(id);
        }
        assert.equal((await f.read(id)).releaseState, "pending-signature");
        await f.advance(id, 400);
        f.setSourceFailure(true); await f.generate(id, 503); f.setSourceFailure(false);
        const report = await f.generate(id);
        assert.deepEqual(report.model.platformResults.map(item => item.targetId), targets);
        assert.equal((await f.generate(id)).id, report.id);
        await f.sign(report.id, "member", 403);
        const first = reverse ? "root" : "admin", second = reverse ? "admin" : "root";
        await f.sign(report.id, first);
        await f.sign(report.id, first, 400);
        await f.sign(report.id, first === "root" ? "root2" : "admin2", 400);
        await f.generate(id, 400);
        await f.sign(report.id, second, 400);
        assert.equal((await f.read(id)).releaseState, "pending-release");
        if (targets.length === 3 && reverse) {
          await f.update(id, { testing: { [targets[0]!]: { content: "签发后调整验证范围" } } });
          assert.equal((await f.read(id)).releaseState, "pending-signature");
          await f.advance(id, 400);
          let replacement = await f.generate(id);
          assert.deepEqual(replacement.signatures, []);
          await f.sign(replacement.id, "root");
          const attachment = new FormData();
          attachment.set("category", "testing"); attachment.set("targetId", targets[0]!);
          attachment.set("attachment", new Blob(["updated test plan"], { type: "application/pdf" }), "test-plan.pdf");
          const upload = await fetch(`${f.base}/api/v1/management/tasks/${id}/attachment`, { method: "POST", headers: { "x-test-actor": "admin" }, body: attachment });
          assert.equal(upload.status, 201);
          await f.sign(replacement.id, "admin", 400);
          replacement = await f.generate(id);
          assert.deepEqual(replacement.signatures, []);
          await f.sign(replacement.id, "admin");
        }
        await f.generate(id, 400);
        const online = await f.advance(id);
        assert.equal(online.releaseState, "launched");
        await f.advance(id, 400);
        await f.sign(report.id, second, 400);
        for (const targetId of targets) assert.equal(online.targetProgress![targetId]!.releaseState, "launched");
        if (targets.length === 1) {
          const old = online.targetProgress![targets[0]!]!;
          await f.update(id, { linkedTargets: flowTargets.slice(0, 2) });
          for (const stage of WORKFLOW_STAGES.slice(0, -1)) {
            assert.deepEqual((await f.read(id)).targetProgress![targets[0]!], old);
            await f.generate(id, 400);
            if (supportsProgressStatus(stage.id)) await f.update(id, { targetId: flowTargets[1], progressStatus: "completed" });
            await f.advance(id);
          }
          const combined = await f.generate(id);
          assert.notEqual(combined.id, report.id);
          assert.equal(combined.model.platformResults.length, 2);
          assert.deepEqual(combined.signatures, []);
          const signing = await Promise.all(["admin", "root"].map(actor => f.raw(`/api/v1/test-reports/${combined.id}/sign`, "POST", { expectedReviewRevision: 0 }, actor)));
          assert.deepEqual(signing.map(result => result.status).sort(), [200, 400]);
          const allOnline = await f.advance(id);
          assert.equal(allOnline.releaseState, "launched");
          assert.deepEqual(allOnline.targetProgress![targets[0]!], old);
        }
      });
    }
  } finally { await f.close(); }
});

test("obsolete mutations are rejected and stale requests cannot skip stages or overwrite another platform", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create();
    for (const body of [{ progress: "release-flow" }, { progress: "test-running" }, { currentProgress: "launched" }, { releaseState: "pending-release" }, { targetProgress: {} }, { linkedApps: [] }, { progressStatus: "completed" }]) await f.update(task.id, body, "root", 400);
    await f.json(`/api/v1/management/tasks/${task.id}/advance`, "POST", { targetId: flowTargets[0], expectedUpdatedAt: task.updatedAt }, "root", 400);
    await f.json(`/api/v1/management/tasks/${task.id}/advance`, "POST", {}, "root", 400);
    const duplicate = await Promise.all([1, 2].map(() => f.raw(`/api/v1/management/tasks/${task.id}/advance`, "POST", { expectedUpdatedAt: task.updatedAt })));
    assert.deepEqual(duplicate.map(item => item.status).sort(), [200, 400]);
    assert.equal((await f.read(task.id)).currentProgress, "test-ready");
    await f.advance(task.id);
    const initial = await f.read(task.id);
    const saved = await f.update(task.id, { expectedUpdatedAt: initial.updatedAt, targetId: flowTargets[0], progressStatus: "completed", testing: { [flowTargets[0]!]: { content: "安卓验证" } } });
    await f.update(task.id, { expectedUpdatedAt: initial.updatedAt, targetId: flowTargets[1], progressStatus: "completed", testing: { [flowTargets[1]!]: { content: "iOS 验证" } } }, "root", 400);
    assert.deepEqual(await f.read(task.id), saved);
    const empty = await f.create([]);
    await f.advance(empty.id, 400);
    await f.generate(empty.id, 400);
    const damaged = await f.read(task.id);
    delete damaged.targetProgress![flowTargets[2]!];
    await f.repository.saveCandidate(damaged);
    await f.advance(task.id, 400);
    await f.update(task.id, { linkedTargets: flowTargets }, "root", 400);
    assert.equal((await f.repository.findCandidate(task.id))!.targetProgress![flowTargets[2]!], undefined);
    const old = await f.create([flowTargets[0]!]);
    Reflect.set(old.targetProgress![flowTargets[0]!]!, "currentProgress", "launched");
    await f.repository.saveCandidate(old);
    await f.advance(old.id, 400);
    await f.generate(old.id, 400);
    assert.equal((await f.repository.findCandidate(old.id))!.targetProgress![flowTargets[0]!]!.currentProgress, "launched", "invalid old stage data is rejected, never converted");
  } finally { await f.close(); }
});

const states: Array<{ stage: WorkflowProgress; status: WorkflowProgressStatus; release?: ReleaseFlowState; position: number }> = [
  { stage: "to-submit", status: "in-progress", position: 0 }, { stage: "test-ready", status: "in-progress", position: 1 },
  ...(["test-running", "pre-release-running", "install-running"] as const).flatMap((stage, index) => (["in-progress", "blocked", "paused", "completed"] as const).map(status => ({ stage, status, position: index + 2 }))),
  ...(["pending-signature", "pending-release", "launched"] as const).map((release, index) => ({ stage: "release-flow" as const, status: release === "launched" ? "completed" as const : "in-progress" as const, release, position: index + 5 })),
];
function withStates(task: ReleaseCandidate, selected: typeof states): ReleaseCandidate {
  const result = structuredClone(task);
  result.linkedTargets = flowTargets.slice(0, selected.length);
  result.targetProgress = Object.fromEntries(selected.map((state, index) => {
    const progress: PlatformProgress = { currentProgress: state.stage, progressStatus: state.status, releaseState: state.release, progressPercent: state.status === "completed" ? 100 : 30, blockers: state.status === "paused" || state.status === "blocked" ? ["待处理"] : [], evidenceCount: 0, updatedAt: task.updatedAt,
      checkpoints: Object.fromEntries(WORKFLOW_STAGES.map((stage, i) => [stage.id, { status: i < Math.min(state.position, 5) || (stage.id === state.stage && state.status === "completed") ? "passed" : stage.id === state.stage ? "in-progress" : "pending", evidenceCount: 0 }])) as PlatformProgress["checkpoints"] };
    return [flowTargets[index], progress];
  }));
  aggregatePlatformProgress(result);
  return result;
}
function allowed(states: ReadonlyArray<{ position: number; status: WorkflowProgressStatus }>) {
  const position = Math.min(...states.map(state => state.position));
  if (position === 5 || position === 7) return false;
  return position < 2 || position === 6 || states.filter(state => state.position === position).every(state => state.status === "completed");
}

test("all 4,913 three-platform state combinations agree with the independent gate, and all 289 pairs advance atomically over HTTP", async () => {
  const f = await releaseFlowHttp();
  try {
    const original = await f.create();
    for (const a of states) for (const b of states) for (const c of states) {
      const selected = [a, b, c];
      assert.equal(!workflowAdvanceState(withStates(original, selected)).reason, allowed(selected), JSON.stringify(selected));
    }
    for (const a of states) for (const b of states) {
      const selected = [a, b], before = withStates(original, selected);
      await f.repository.saveCandidate(before);
      const after = await f.advance(before.id, allowed(selected) ? 200 : 400);
      const persisted = (await f.repository.findCandidate(before.id))!;
      if (!allowed(selected)) { assert.deepEqual(persisted, before); continue; }
      const earliest = Math.min(a.position, b.position);
      for (const [index, state] of selected.entries()) {
        const target = flowTargets[index]!;
        if (state.position > earliest) assert.deepEqual(after.targetProgress![target], JSON.parse(JSON.stringify(before.targetProgress![target])));
        else if (earliest === 6) assert.equal(after.targetProgress![target]!.releaseState, "launched");
        else assert.equal(after.targetProgress![target]!.currentProgress, WORKFLOW_STAGES[earliest + 1]!.id);
      }
    }
  } finally { await f.close(); }
});
