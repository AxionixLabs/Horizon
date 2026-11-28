import assert from "node:assert/strict";
import test from "node:test";
import { flowTargets, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { supportsProgressStatus, WORKFLOW_STAGES, type PlatformProgress, type ReleaseCandidate, type ReleaseFlowState, type WorkflowProgress, type WorkflowProgressStatus } from "../../src/release-testing/types.js";
import { aggregatePlatformProgress, platformAdvanceState } from "../../src/release-testing/workflow.js";

test("independent HTTP lifecycle supports one report for multiple selected platforms and either signer role", async t => {
  const f = await releaseFlowHttp();
  try {
    for (const targets of [flowTargets.slice(0, 1), flowTargets.slice(0, 2), flowTargets]) {
      for (const reverse of [false, true]) await t.test(`${targets.length} platforms / ${reverse ? "reverse" : "forward"}`, async () => {
        const task = await f.create(targets), id = task.id;
        const order = reverse ? [...targets].reverse() : targets;
        await f.advance(id, 403, "member", targets[0]);
        await f.generate(id, 400);
        for (const targetId of order) {
          for (const stage of WORKFLOW_STAGES.slice(0, -1)) {
            const before = await f.read(id);
            if (supportsProgressStatus(stage.id)) {
              await f.update(id, { targetId, progressStatus: "completed" }, "member", 403);
              for (const progressStatus of ["in-progress", "blocked", "paused"] as const) {
                await f.update(id, { targetId, progressStatus, blockers: progressStatus === "paused" ? ["等待资源"] : [] }, "admin");
                await f.advance(id, 400, "root", targetId);
              }
              await f.update(id, { targetId, progressStatus: "completed", blockers: [] }, "admin");
            }
            const after = await f.advance(id, 200, "root", targetId);
            for (const other of targets.filter(value => value !== targetId)) assert.deepEqual(after.targetProgress![other], before.targetProgress![other]);
          }
          await f.advance(id, 400, "root", targetId);
        }
        f.setSourceFailure(true); await f.generate(id, 503); f.setSourceFailure(false);
        const report = await f.generate(id);
        assert.deepEqual(report.targetIds, [...targets].sort());
        assert.deepEqual(report.model.platformResults.map(item => item.targetId), targets);
        assert.equal((await f.generate(id)).id, report.id);
        await f.sign(report.id, "member", 403);
        await f.submit(report.id);
        await f.sign(report.id, reverse ? "root" : "admin");
        await f.sign(report.id, "root2", 400);
        await f.generate(id, 400);
        for (const targetId of order) {
          const before = await f.read(id), after = await f.advance(id, 200, "root", targetId);
          assert.equal(after.targetProgress![targetId]!.releaseState, "launched");
          for (const other of targets.filter(value => value !== targetId)) assert.deepEqual(after.targetProgress![other], before.targetProgress![other]);
          await f.advance(id, 400, "root", targetId);
        }
        assert.equal((await f.read(id)).releaseState, "launched");
      });
    }
  } finally { await f.close(); }
});

test("explicit platform scope and revisions reject missing, foreign, duplicated and stale operations", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create(), targetId = flowTargets[0]!;
    for (const body of [{ progress: "release-flow" }, { currentProgress: "launched" }, { releaseState: "pending-release" }, { targetProgress: {} }, { linkedApps: [] }, { progressStatus: "completed" }]) await f.update(task.id, body, "root", 400);
    for (const body of [{}, { expectedUpdatedAt: task.updatedAt }, { expectedUpdatedAt: task.updatedAt, targetId: "foreign" }, { expectedUpdatedAt: task.updatedAt, targetIds: flowTargets }]) await f.json(`/api/v1/management/tasks/${task.id}/advance`, "POST", body, "root", 400);
    for (const targetIds of [undefined, [], [targetId, targetId], ["foreign"]]) await f.json("/api/v1/test-reports", "POST", { candidateId: task.id, targetIds }, "root", 400);
    const duplicate = await Promise.all([1, 2].map(() => f.raw(`/api/v1/management/tasks/${task.id}/advance`, "POST", { targetId, expectedUpdatedAt: task.updatedAt })));
    assert.deepEqual(duplicate.map(item => item.status).sort(), [200, 400]);
    assert.equal((await f.read(task.id)).targetProgress![targetId]!.currentProgress, "test-ready");
    await f.advance(task.id, 200, "root", targetId);
    const initial = await f.read(task.id);
    const saved = await f.update(task.id, { expectedUpdatedAt: initial.updatedAt, targetId, progressStatus: "completed" });
    await f.update(task.id, { expectedUpdatedAt: initial.updatedAt, targetId: flowTargets[1], progressStatus: "completed" }, "root", 400);
    assert.deepEqual(await f.read(task.id), saved);
    const empty = await f.create([]); await f.advance(empty.id, 400); await f.generate(empty.id, 400);
    const damaged = await f.read(task.id); delete damaged.targetProgress![flowTargets[2]!]; await f.repository.saveCandidate(damaged);
    await f.advance(task.id, 400, "root", flowTargets[2]);
    await f.advance(task.id, 200, "root", targetId);
    const old = await f.create([targetId]); Reflect.set(old.targetProgress![targetId]!, "currentProgress", "launched"); await f.repository.saveCandidate(old);
    await f.advance(old.id, 400); await f.generate(old.id, 400);
  } finally { await f.close(); }
});

const states: Array<{ stage: WorkflowProgress; status: WorkflowProgressStatus; release?: ReleaseFlowState; position: number }> = [
  { stage: "to-submit", status: "in-progress", position: 0 }, { stage: "test-ready", status: "in-progress", position: 1 },
  ...(["test-running", "pre-release-running", "install-running"] as const).flatMap((stage, index) => (["in-progress", "blocked", "paused", "completed"] as const).map(status => ({ stage, status, position: index + 2 }))),
  ...(["report-preparation", "pending-signature", "pending-release", "launched"] as const).map((release, index) => ({ stage: "release-flow" as const, status: release === "launched" ? "completed" as const : "in-progress" as const, release, position: index + 5 })),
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
function allowed(state: { position: number; status: WorkflowProgressStatus }) {
  if ([5, 6, 8].includes(state.position)) return false;
  return state.position < 2 || state.position === 7 || state.status === "completed";
}

test("5,832 mixed states keep every platform gate independent; 324 pairs only mutate the chosen platform over HTTP", async () => {
  const f = await releaseFlowHttp();
  try {
    const original = await f.create();
    for (const a of states) for (const b of states) for (const c of states) {
      const selected = [a, b, c], task = withStates(original, selected);
      for (const [i, state] of selected.entries()) assert.equal(!platformAdvanceState(task, flowTargets[i]!).reason, allowed(state), JSON.stringify(selected));
    }
    for (const a of states) for (const b of states) {
      const before = withStates(original, [a, b]); await f.repository.saveCandidate(before);
      const after = await f.advance(before.id, allowed(a) ? 200 : 400, "root", flowTargets[0]);
      const persisted = (await f.repository.findCandidate(before.id))!;
      if (!allowed(a)) { assert.deepEqual(persisted, before); continue; }
      assert.deepEqual(after.targetProgress![flowTargets[1]!], JSON.parse(JSON.stringify(before.targetProgress![flowTargets[1]!])));
      if (a.position === 7) assert.equal(after.targetProgress![flowTargets[0]!]!.releaseState, "launched");
      else assert.equal(after.targetProgress![flowTargets[0]!]!.currentProgress, WORKFLOW_STAGES[a.position + 1]!.id);
    }
  } finally { await f.close(); }
});
