import assert from "node:assert/strict";
import { it } from "node:test";
import { flowActor, flowTargets, releaseFlowHttp } from "../helpers/release-flow-http.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";
import type { TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";
import type { ReportTaskWorkspace, TestReport } from "../../src/test-reports/types.js";
import { supportsProgressStatus, WORKFLOW_STAGES } from "../../src/release-testing/types.js";

it("creates unassigned tasks, reserves changes to administrators, and transfers ownership without losing progress", async () => {
  const member = { ...flowActor("member"), personnelUserId: "owner-user" };
  const f = await releaseFlowHttp([], { member });
  try {
    const targetId = flowTargets[0]!;
    const input = { projectId: f.project.id, title: "先登记后分配", linkedTargets: [targetId] };
    await f.json("/api/v1/management/tasks", "POST", input, "member", 403);
    const task = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", input, "admin", 201);
    assert.equal(task.owner, "");
    assert.deepEqual(task.assignees, { ownerId: "", supportIds: [], relatedIds: [] });
    assert.equal(task.currentProgress, "to-submit");
    const empty = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { ...input, owner: "", assignees: { ownerId: "", supportIds: ["owner-person"], relatedIds: [] } }, "admin", 201);
    assert.equal(empty.owner, ""); assert.deepEqual(empty.testSupports, ["负责人"]);
    const before = await f.read(task.id);
    for (const patch of [{ title: "不能编辑" }, { targetId, progressPercent: 100 }, { requirement: { source: "text", summary: "不能编辑" } }, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }]) {
      await f.update(task.id, patch, "member", 403);
    }
    await f.update(empty.id, { targetId, progressPercent: 100 }, "member", 403);
    await f.advance(task.id, 403, "member", targetId);
    assert.deepEqual(await f.read(task.id), before);
    await f.advance(task.id, 400, "admin", targetId);
    await f.update(task.id, { targetId, progressPercent: 100 }, "admin", 400);
    await f.update(task.id, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "admin");
    await f.update(task.id, { targetId, progressPercent: 37, requirement: { source: "text", summary: "管理员预先整理" } }, "admin");
    const assigned = await f.read(task.id);
    assert.equal(assigned.targetProgress![targetId]!.progressPercent, 37);
    await f.update(task.id, { targetId, progressPercent: 62 }, "member");
    await f.update(task.id, { assignees: { ownerId: "", supportIds: [], relatedIds: [] } }, "member", 403);
    const cleared = await f.update(task.id, { assignees: { ownerId: "", supportIds: ["owner-person"], relatedIds: [] } }, "admin");
    assert.equal(cleared.owner, ""); assert.equal(cleared.targetProgress![targetId]!.progressPercent, 62);
    assert.equal(cleared.requirement?.summary, "管理员预先整理");
    await f.update(task.id, { targetId, progressPercent: 100 }, "member", 403);
    await f.update(task.id, { targetId, progressPercent: 100 }, "admin", 400);
    await f.update(task.id, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "admin");
    await f.advance(task.id, 400, "admin", targetId);
    await f.update(task.id, { targetId, progressPercent: 100 }, "admin");
    await f.advance(task.id, 200, "admin", targetId);
    const board = (actor: string, query: string) => f.json<TaskWorkspaceBoard>(`/api/v1/management/board?${query}`, "GET", undefined, actor);
    assert.equal((await board("admin", "view=actionable&unassigned=true")).taskPage.total, 2);
    assert.equal((await board("member", "view=actionable")).taskPage.total, 0);
    assert.equal((await board("member", "mine=true")).taskPage.total, 0);
    assert.equal((await board("member", "unassigned=true")).taskPage.total, 2);
    await f.json("/api/v1/management/board?unassigned=true&mine=true", "GET", undefined, "admin", 400);
    await f.json("/api/v1/management/board?unassigned=invalid", "GET", undefined, "admin", 400);
    await f.update(task.id, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "admin");
    assert.equal((await board("admin", "unassigned=true")).taskPage.total, 1);
    await f.repository.savePersonnel((await f.repository.listPersonnel()).map(person => ({ ...person, enabled: false })));
    await f.update(task.id, { targetId, progressPercent: 40 }, "member", 403);
    await f.update(task.id, { targetId, progressPercent: 40 }, "admin", 400);
  } finally { await f.close(); }
});

it("blocks progress edits and stage advancement for unassigned App, Web and productivity tasks", async () => {
  const f = await releaseFlowHttp();
  try {
    const web = await f.json<{ id: string }>("/api/v1/management/projects", "POST", { name: "未分配 Web", owner: "负责人", business: "web", targets: [flowTargets[0]] }, "root", 201);
    const productivity = await f.json<{ id: string }>("/api/v1/management/projects", "POST", { name: "未分配效能", owner: "负责人", business: "productivity", targets: [flowTargets[0]] }, "root", 201);
    for (const [label, projectId] of [["App", f.project.id], ["Web", web.id], ["效能平台", productivity.id]] as const) {
      const task = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", {
        projectId, title: `${label} 未分配任务`, owner: "", assignees: { ownerId: "", supportIds: [], relatedIds: [] }, linkedTargets: [flowTargets[0]],
      }, "admin", 201);
      await f.update(task.id, { targetId: flowTargets[0], progressPercent: 50 }, "admin", 400);
      await f.advance(task.id, 400, "admin", flowTargets[0]);
      await f.update(task.id, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "admin");
      await f.update(task.id, { targetId: flowTargets[0], progressPercent: 50 }, "admin", 200);
    }
  } finally { await f.close(); }
});

it("requires an assigned owner for reports and invalidates a pending application when ownership is cleared", async () => {
  const member = { ...flowActor("member"), personnelUserId: "owner-user" };
  const f = await releaseFlowHttp([], { member });
  try {
    const targetId = flowTargets[0]!;
    const task = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: f.project.id, title: "待分配报告", linkedTargets: [targetId] }, "admin", 201);
    for (const stage of WORKFLOW_STAGES.slice(0, -1)) {
      if (supportsProgressStatus(stage.id)) await f.update(task.id, { targetId, progressStatus: "completed" }, "admin");
      await f.advance(task.id, 200, "admin", targetId);
    }
    for (const actor of ["root", "admin", "member"]) {
      await f.generate(task.id, 403, actor);
      const workspace = await f.json<ReportTaskWorkspace>(`/api/v1/test-reports/workspace/data?candidateId=${task.id}`, "GET", undefined, actor);
      assert.equal(workspace.canGenerate, false);
      assert.match(workspace.generationBlockedReason!, /尚未分配主责/);
    }
    await f.update(task.id, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "admin");
    const report = await f.generate(task.id, 201, "member");
    await f.sign(report.id, "admin", 400);
    await f.submit(report.id, "member");
    const snapshot = structuredClone((await f.reports.findReport(report.id))!);
    await f.update(task.id, { assignees: { ownerId: "", supportIds: [], relatedIds: [] } }, "admin");
    const cleared = await f.read(task.id);
    assert.equal(cleared.targetProgress![targetId]!.releaseState, "report-preparation");
    assert.equal(cleared.targetProgress![targetId]!.releaseReportId, undefined);
    await f.sign(report.id, "admin", 400);
    await f.submit(report.id, "member", 403);
    const invalid = await f.json<TestReport>(`/api/v1/test-reports/${report.id}`);
    assert(invalid.invalidReason || invalid.signingBlockedReason);
    assert.deepEqual((await f.reports.findReport(report.id))!.model, snapshot.model);
    await f.update(task.id, { assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "admin");
    const fresh = await f.generate(task.id, 201, "member");
    assert.notEqual(fresh.id, report.id);
    assert.equal(fresh.approvalState, "draft");
    await f.submit(fresh.id, "member");
    await f.sign(fresh.id, "admin");
  } finally { await f.close(); }
});
