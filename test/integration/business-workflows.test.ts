import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp, flowActor, flowTargets } from "../helpers/release-flow-http.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { workflowProfile } from "../../src/release-testing/workflow-profiles.js";
import { supportsProgressStatus } from "../../src/release-testing/types.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";
import { notificationStageText } from "../../src/release-testing/notification-workflow.js";
import { platformAdvanceState } from "../../src/release-testing/workflow.js";
import { taskStageOptions, type TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";
import { attentionQueue } from "../../frontend/features/testing/task-attention-model.js";
import { createHeaderModel } from "../../frontend/features/testing/header-model.js";
import { projectStats } from "../../frontend/features/testing/board-model.js";
import { TestReportService } from "../../src/test-reports/service.js";

for (const business of ["app", "web", "productivity"] as const) {
  it(`${business}: follows its own completion gates and independent platform route`, async () => {
    const f = await releaseFlowHttp();
    try {
      const service = new ReleaseTestingService(f.repository), profile = workflowProfile(business);
      await service.updateProject(f.project.id, { business });
      let task = await f.create();
      const targetId = flowTargets[0]!, sibling = structuredClone(task.targetProgress![flowTargets[1]!]!);
      assert.equal(task.currentProgress, profile.stages[0]!.id);
      assert.equal(Boolean(task.testing), profile.testing);
      const move = () => service.advanceCandidate(task.id, { targetId, expectedUpdatedAt: task.updatedAt }, flowActor());
      for (const stage of profile.stages.slice(0, -1)) {
        assert.equal(task.targetProgress![targetId]!.currentProgress, stage.id);
        if (supportsProgressStatus(stage.id)) {
          await assert.rejects(move, /尚未完成/);
          task = await f.update(task.id, { targetId, progressStatus: "paused", blockers: ["插单暂停"] });
          await assert.rejects(move, /已暂停/);
          task = await f.update(task.id, { targetId, progressStatus: "blocked" });
          await assert.rejects(move, /待修复/);
          task = await f.update(task.id, { targetId, progressStatus: "completed" });
          await assert.rejects(move, /阻塞说明/);
          task = await f.update(task.id, { targetId, progressStatus: "completed", blockers: [] });
          const gate = platformAdvanceState(task, targetId, profile);
          assert.equal(gate.reason, undefined);
          const text = notificationStageText(task.targetProgress![targetId], gate, profile);
          if (business !== "app") assert.doesNotMatch(JSON.stringify(text), /预发|内测|报告|签发/);
          if (stage.id === "development-running") assert.equal(text.guidance, "可推进至自测");
          const board = await service.board();
          assert.equal(attentionQueue(board, [task])[0]?.signals[0]?.kind, "ready");
          assert.equal(createHeaderModel(board).projects[0]?.readyCount, 1);
          const filtered = await f.json<TaskWorkspaceBoard>(`/api/v1/management/board?view=attention&stage=${stage.id}&attention=ready`);
          assert.equal(filtered.taskPage.total, 1);
        }
        const oldRevision = task.updatedAt;
        task = await move();
        const stale = await f.raw(`/api/v1/management/tasks/${task.id}/advance`, "POST", { targetId, expectedUpdatedAt: oldRevision });
        assert.equal(stale.status, 400);
        assert.deepEqual(task.targetProgress![flowTargets[1]!], sibling);
      }
      assert.equal(task.targetProgress![targetId]!.releaseState, profile.reports ? "report-preparation" : "pending-release");
      if (profile.reports) await assert.rejects(move, /尚未完成签发/);
      else {
        const owner = { roles: ["member"], personnelUserId: "owner-user" };
        await assert.rejects(() => service.advanceCandidate(task.id, { targetId, expectedUpdatedAt: task.updatedAt }, owner), /上线由管理员/);
        task = await move();
        assert.equal(task.targetProgress![targetId]!.releaseState, "launched");
        await assert.rejects(move, /已上线/);
        const board = await service.board();
        const single = { ...task, ...task.targetProgress![targetId]!, linkedTargets: [targetId] };
        assert.equal(projectStats(board, [single]).progress, 100);
      }
    } finally { await f.close(); }
  });
}

it("saves optional self-test content per platform, validates HTTP input and rejects stale or unauthorized writes", async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository);
    await service.updateProject(f.project.id, { business: "productivity" });
    let task = await f.create();
    const path = `/api/v1/management/tasks/${task.id}`;
    const [first, second] = flowTargets as [string, string, string];
    task = await f.update(task.id, { expectedUpdatedAt: task.updatedAt, selfTesting: { [first]: { content: "  验证导出流程\n结果通过  " } } });
    const firstNotes = structuredClone(task.selfTesting![first]);
    task = await f.update(task.id, { expectedUpdatedAt: task.updatedAt, selfTesting: { [second]: { content: "第二平台验证" } } });
    assert.deepEqual(task.selfTesting![first], firstNotes);
    assert.equal(task.selfTesting![first]!.content, "验证导出流程\n结果通过");
    assert.deepEqual((await f.read(task.id)).selfTesting, task.selfTesting);
    const page = await f.json<TaskWorkspaceBoard>("/api/v1/management/board");
    assert.equal(page.candidates[0]!.selfTesting, undefined, "list summaries exclude detail content");
    const baseline = structuredClone(task);
    for (const selfTesting of [[], { missing: { content: "非法平台" } }, { [first]: { content: 42 } }, { [first]: { content: "x".repeat(20_001) } }, { [first]: { content: "text", injected: true } }]) {
      assert.equal((await f.raw(path, "PATCH", { selfTesting })).status, 400);
      assert.deepEqual(await f.read(task.id), baseline);
    }
    assert.equal((await f.raw(path, "PATCH", { expectedUpdatedAt: "stale", selfTesting: { [first]: { content: "覆盖" } } })).status, 400);
    assert.equal((await f.raw(path, "PATCH", { selfTesting: { [first]: { content: "覆盖" } } }, "member")).status, 403);
    for (const body of [{ testing: {} }, { submissions: {} }, { plannedSubmitDate: "2026-12-01" }]) assert.equal((await f.raw(path, "PATCH", body)).status, 400);
    task = await f.update(task.id, { selfTesting: { [first]: { content: "" } } });
    assert.equal(task.selfTesting![first]!.content, undefined);
    assert.equal(task.selfTesting![second]!.content, "第二平台验证");
    // No notes are required for the other platform: completion status is the gate.
    const owner = { roles: ["member"], personnelUserId: "owner-user" };
    for (const stage of ["development-ready", "development-running", "self-testing"] as const) {
      assert.equal(task.targetProgress![first]!.currentProgress, stage);
      if (supportsProgressStatus(stage)) task = await service.updateCandidate(task.id, { targetId: first, progressPercent: 100 }, owner);
      task = await service.advanceCandidate(task.id, { targetId: first, expectedUpdatedAt: task.updatedAt }, owner);
    }
    assert.equal(task.targetProgress![first]!.releaseState, "pending-release");
  } finally { await f.close(); }
});

it("restricts corrections, filters, report APIs and content to each business workflow", async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository);
    for (const business of ["web", "productivity"] as const) {
      await service.updateProject(f.project.id, { business });
      let task = await f.create([flowTargets[0]!]);
      const path = `/api/v1/management/tasks/${task.id}`;
      for (const progress of business === "web" ? ["pre-release-running", "install-running", "development-running", "self-testing"] : ["to-submit", "test-ready", "test-running", "install-running"]) {
        assert.equal((await f.raw(path + "/stage-correction", "POST", { targetId: flowTargets[0], expectedUpdatedAt: task.updatedAt, reason: "修正", progress })).status, 400);
      }
      for (const stage of workflowProfile(business).stages.filter(stage => stage.selectable && stage.id !== task.currentProgress)) {
        task = await f.json<ReleaseCandidate>(path + "/stage-correction", "POST", { targetId: flowTargets[0], expectedUpdatedAt: task.updatedAt, reason: "修正", progress: stage.id });
        assert.equal(task.targetProgress![flowTargets[0]!]!.progressPercent, 0);
      }
      for (const progress of ["release-flow", "pending-release", "launched"]) assert.equal((await f.raw(path + "/stage-correction", "POST", { targetId: flowTargets[0], expectedUpdatedAt: task.updatedAt, reason: "跳过", progress })).status, 400);
      const generated = await f.raw("/api/v1/test-reports", "POST", { candidateId: task.id, targetIds: task.linkedTargets });
      assert.equal(generated.status, 400); assert.match(await generated.text(), /无需测试报告/);
      assert.equal((await f.raw(`/api/v1/test-reports/workspace/data?candidateId=${task.id}`)).status, 400);
      if (business === "web") assert.equal((await f.raw(path, "PATCH", { selfTesting: {} })).status, 400);
      const options = taskStageOptions(await f.repository.listProjects(), f.project.id);
      assert(!options.some(option => ["pre-release-running", "install-running", "pending-signature", "report-preparation"].includes(option.value)));
      assert(options.some(option => option.value === (business === "web" ? "test-running" : "self-testing")));
      await f.repository.deleteCandidate(task.id);
    }
  } finally { await f.close(); }
});

it("keeps historical reports read-only when a project no longer uses the App workflow", async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository), reports = new TestReportService(f.reports, f.repository);
    let task = await f.create([flowTargets[0]!]);
    task = await service.correctCandidateStage(task.id, { targetId: flowTargets[0]!, expectedUpdatedAt: task.updatedAt, progress: "install-running", reason: "准备报告验证" }, flowActor());
    await f.update(task.id, { targetId: flowTargets[0], progressStatus: "completed" });
    await f.advance(task.id);
    const report = await f.generate(task.id); await f.submit(report.id);
    await service.updateProject(f.project.id, { business: "web" });
    const before = await f.read(task.id);
    const history = await reports.getReport(report.id, flowActor());
    assert.match(history.invalidReason!, /仅供查阅/);
    assert(Object.values(history.actions!).every(value => !value));
    const signed = await f.raw(`/api/v1/test-reports/${report.id}/sign`, "POST", { expectedReviewRevision: history.reviewRevision });
    assert.equal(signed.status, 400); assert.match(await signed.text(), /无需测试报告/);
    assert.deepEqual(await f.read(task.id), before);
  } finally { await f.close(); }
});
