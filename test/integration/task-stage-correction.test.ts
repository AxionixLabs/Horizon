import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp, flowActor, flowTargets } from "../helpers/release-flow-http.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { CORRECTABLE_PROGRESS_IDS, type ReleaseCandidate } from "../../src/release-testing/types.js";
import { profileAllowsStage, workflowProfile } from "../../src/release-testing/workflow-profiles.js";
import { GROUP_PERMISSION_KEYS, hasPermission } from "../../src/security/types.js";
import { scopedTaskFingerprint } from "../../src/release-testing/task-approval.js";

it("restricts stage corrections to super admins and rejects release stages and stale writes", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create();
    const stored = await f.repository.findCandidate(task.id);
    const path = `/api/v1/management/tasks/${task.id}/stage-correction`;
    const input = { expectedUpdatedAt: task.updatedAt, targetId: flowTargets[0], progress: "test-running", reason: "修正平台阶段" };
    for (const actor of ["admin", "member"]) assert.equal((await f.raw(path, "POST", input, actor)).status, 403);
    assert.equal(GROUP_PERMISSION_KEYS.some(value => String(value) === "task:stage:correct"), false);
    assert.equal(hasPermission({ ...flowActor("admin"), permissions: ["task:stage:correct"] }, "task:stage:correct"), false);
    const service = new ReleaseTestingService(f.repository);
    await assert.rejects(service.correctCandidateStage(task.id, { ...input, targetId: flowTargets[0]! }, flowActor("admin")), /只有超级管理员/);
    await assert.rejects(service.correctCandidateStage(task.id, { ...input, targetId: flowTargets[0]!, extra: true } as Parameters<typeof service.correctCandidateStage>[1], flowActor()), /不支持/);
    for (const progress of ["release-flow", "report-preparation", "pending-release", "launched", "unknown", null]) {
      assert.equal((await f.raw(path, "POST", { ...input, progress })).status, 400);
    }
    for (const invalid of [{ reason: " " }, { reason: "a".repeat(501) }, { reason: 12 }, { expectedUpdatedAt: "old" }, { targetId: "other" }, { progress: "to-submit" }, { releaseState: "launched" }, { actor: { id: "forged" } }]) {
      assert.equal((await f.raw(path, "POST", { ...input, ...invalid })).status, 400);
    }
    assert.equal((await f.raw(path.replace(task.id, "missing"), "POST", input)).status, 404);
    await f.update(task.id, { progress: "install-running" }, "root", 400);
    assert.deepEqual(await f.repository.findCandidate(task.id), stored, "rejected corrections must not change the task");

    const responses = await Promise.all([f.raw(path, "POST", input), f.raw(path, "POST", { ...input, progress: "pre-release-running" })]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
    const changed = await f.read(task.id);
    assert.equal(changed.stageCorrections?.length, 1);
    assert.equal(changed.stageCorrections![0]!.actor.id, "root");
    assert.equal(changed.stageCorrections![0]!.before.currentProgress, "to-submit");
    assert.equal(changed.stageCorrections![0]!.reason, input.reason);
    assert.equal(changed.targetProgress![flowTargets[0]!]!.checkpoints["to-submit"].status, "skipped");
    assert.equal(changed.coverage.done, 0, "jumped stages are not successful tests");
    for (const targetId of flowTargets.slice(1)) assert.deepEqual(changed.targetProgress![targetId], task.targetProgress![targetId]);
    assert.equal(changed.currentProgress, "to-submit", "overview remains at the earliest platform");
  } finally { await f.close(); }
});

it("resets the selected platform, preserves evidence and records all allowed corrections", async () => {
  const f = await releaseFlowHttp();
  try {
    let task = await f.create();
    const targetId = flowTargets[0]!;
    const path = `/api/v1/management/tasks/${task.id}/stage-correction`;
    task = await f.json<ReleaseCandidate>(path, "POST", { expectedUpdatedAt: task.updatedAt, targetId, progress: "pre-release-running", reason: "补录已有任务" });
    task = await f.update(task.id, { targetId, progressStatus: "paused", progressPercent: 80, blockers: ["支援插单"] });
    const original = structuredClone(task);
    task.targetProgress![targetId]!.checkpoints["test-running"] = { status: "passed", evidenceCount: 2, decidedAt: "2026-11-01T00:00:00Z", note: "已通过" };
    task.targetProgress![targetId]!.evidenceCount = 2;
    await f.repository.saveCandidate(task);
    await f.repository.saveAttachment({ id: "preserved-attachment", candidateId: task.id, targetId, fileName: "测试记录.txt", mediaType: "text/plain", size: 4, data: Buffer.from("test"), createdAt: task.createdAt });
    for (const progress of ["install-running", "to-submit", "test-ready", "test-running", "pre-release-running"] as const) {
      task = await f.json<ReleaseCandidate>(path, "POST", { expectedUpdatedAt: task.updatedAt, targetId, progress, reason: `  调整到 ${progress}  ` });
      const platform = task.targetProgress![targetId]!;
      assert.equal(platform.currentProgress, progress);
      assert.equal(platform.progressStatus, "in-progress");
      assert.equal(platform.progressPercent, 0);
      assert.deepEqual(platform.blockers, []);
      assert.equal(platform.releaseState, undefined);
      assert.equal(platform.checkpoints["release-flow"].status, "pending");
      assert.equal(platform.checkpoints["release-flow"].decidedAt, undefined);
      assert.equal(platform.checkpoints["test-running"].evidenceCount, 2);
      if (progress === "install-running") assert.equal(platform.checkpoints["test-running"].status, "passed");
      if (progress === "to-submit") {
        assert.equal(platform.checkpoints["test-running"].status, "pending");
        assert.equal(platform.checkpoints["test-running"].decidedAt, undefined);
        assert.equal(platform.checkpoints["test-running"].note, undefined);
      }
      for (const other of flowTargets.slice(1)) assert.deepEqual(task.targetProgress![other], original.targetProgress![other]);
    }
    assert.deepEqual(new Set(task.stageCorrections!.map(value => value.progress)), new Set(CORRECTABLE_PROGRESS_IDS.filter(stage => profileAllowsStage(workflowProfile("app"), stage))));
    assert.equal(task.stageCorrections![1]!.before.progressStatus, "paused");
    assert.deepEqual(task.stageCorrections![1]!.before.blockers, ["支援插单"]);
    assert.equal((await f.repository.listAttachments(task.id)).length, 1);
    assert.equal(task.targetProgress![targetId]!.evidenceCount, 2);
    const incomplete = structuredClone(task);
    delete incomplete.targetProgress![flowTargets[1]!];
    await f.repository.saveCandidate(incomplete);
    assert.equal((await f.raw(path, "POST", { expectedUpdatedAt: task.updatedAt, targetId, progress: "to-submit", reason: "修正" })).status, 400);
  } finally { await f.close(); }
});

it("invalidates signed reports after rollback and requires a new report before returning to launch", async () => {
  const f = await releaseFlowHttp();
  try {
    let task = await f.create();
    const service = new ReleaseTestingService(f.repository);
    for (const targetId of flowTargets) task = await service.correctCandidateStage(task.id, { expectedUpdatedAt: task.updatedAt, targetId, progress: "install-running", reason: "恢复内测任务" }, flowActor());
    for (const targetId of flowTargets) task = await f.update(task.id, { targetId, progressStatus: "completed" });
    task = await f.advance(task.id);
    const report = await f.generate(task.id);
    (await f.submit(report.id), await f.sign(report.id, "root"));
    task = await f.read(task.id);
    assert.equal(task.releaseState, "pending-release");
    const signedFingerprint = scopedTaskFingerprint(task, task.linkedTargets);
    const beforeCorrection = task.targetProgress![flowTargets[0]!]!;
    task = await service.correctCandidateStage(task.id, { expectedUpdatedAt: task.updatedAt, targetId: flowTargets[0]!, progress: "test-running", reason: "发现遗漏，回退重测" }, flowActor());
    assert.notEqual(scopedTaskFingerprint(task, task.linkedTargets), signedFingerprint);
    assert.equal(task.currentProgress, "test-running");
    assert.equal(task.releaseState, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(task.stageCorrections!.at(-1)!.before)), beforeCorrection);
    assert.deepEqual(task.stageCorrections!.at(-1)!.invalidatedReleaseTargetIds, [flowTargets[0]]);
    for (const targetId of flowTargets.slice(1)) assert.equal(task.targetProgress![targetId]!.releaseState, "pending-release");
    await f.advance(task.id, 400);
    await f.sign(report.id, "root", 400);
    const historical = await f.json<{ signingBlockedReason?: string; signatures: unknown[] }>(`/api/v1/test-reports/${report.id}`);
    assert.match(historical.signingBlockedReason!, /尚未完成内测/);
    assert.equal(historical.signatures.length, 1);
    for (let stage = 0; stage < 3; stage++) {
      await f.update(task.id, { targetId: flowTargets[0], progressStatus: "completed" });
      task = await f.advance(task.id);
    }
    assert.equal(task.releaseState, "report-preparation");
    await f.sign(report.id, "root", 400);
    const replacement = await f.generate(task.id, 201, "root", [flowTargets[0]!]);
    assert.notEqual(replacement.id, report.id);
    (await f.submit(replacement.id), await f.sign(replacement.id, "admin"));
    task = await f.advance(task.id);
    assert.equal(task.releaseState, "launched");
    task = await service.correctCandidateStage(task.id, { expectedUpdatedAt: task.updatedAt, targetId: flowTargets[0]!, progress: "install-running", reason: "上线状态登记错误" }, flowActor());
    assert.equal(task.currentProgress, "install-running");
    for (const targetId of flowTargets.slice(1)) assert.equal(task.targetProgress![targetId]!.releaseState, "launched", "other platforms' actual launches stay recorded");
  } finally { await f.close(); }
});
