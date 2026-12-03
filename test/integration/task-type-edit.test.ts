import assert from "node:assert/strict";
import { it } from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { recordsFor } from "../../frontend/features/testing/task-detail-model.js";
import type { TaskWorkspaceBoard } from "../../src/release-testing/task-catalog.js";
import type { TaskType } from "../../src/release-testing/types.js";

it("restricts type corrections to administrators and atomically records actual changes without changing workflow or order", async () => {
  const f = await releaseFlowHttp([], { owner: { ...flowActor("member"), personnelUserId: "owner-user" } });
  try {
    const task = await f.read((await f.create()).id), service = new ReleaseTestingService(f.repository);
    const initialHistory = await f.repository.listEvidence(task.id);
    for (const actor of ["owner", "member"]) {
      await f.update(task.id, { taskType: "系统兼容", requirement: { source: "text", summary: "不得部分写入" } }, actor, 403);
      await assert.rejects(service.updateCandidate(task.id, { taskType: "系统兼容" }, actor === "owner" ? { ...flowActor("member"), personnelUserId: "owner-user" } : flowActor("member")), /管理员/);
    }
    for (const taskType of ["不存在", "", null, 123, [], {}]) await f.update(task.id, { taskType }, "admin", 400);
    assert.deepEqual(await f.read(task.id), task);
    assert.deepEqual(await f.repository.listEvidence(task.id), initialHistory);
    const updated = await f.update(task.id, { taskType: "系统兼容", expectedUpdatedAt: task.updatedAt }, "admin");
    assert.equal(updated.taskType, "系统兼容");
    assert.deepEqual(updated.targetProgress, task.targetProgress);
    assert.equal(updated.currentProgress, task.currentProgress);
    assert.equal(updated.sortOrder, task.sortOrder);
    assert.equal(updated.evidenceCount, task.evidenceCount, "metadata history is not execution evidence");
    const history = await f.repository.listEvidence(task.id), change = history.find(row => row.activity?.type === "taskType")!;
    assert.equal(history.length, initialHistory.length + 1);
    assert.equal(change.title, "调整任务类型"); assert.equal(change.targetId, undefined);
    assert.deepEqual(change.activity, { type: "taskType", actor: { id: "admin", name: "admin" }, before: task.taskType, after: "系统兼容" });
    const board = await service.board();
    for (const targetId of ["", ...task.linkedTargets]) {
      const record = recordsFor(board, updated, targetId).find(record => record.id === change.id)!;
      assert.equal(record.scope, "整个任务"); assert.equal(record.actor, "admin");
      assert.deepEqual(record.changes, [{ label: "任务类型", before: task.taskType, after: "系统兼容" }]);
    }
    const filtered = await f.json<TaskWorkspaceBoard>(`/api/v1/management/board?taskType=${encodeURIComponent("系统兼容")}`);
    assert.equal(filtered.taskPage.total, 1); assert.equal(filtered.taskPage.taskTypeCounts["系统兼容"], 1);
    assert.equal(filtered.taskPage.taskTypeCounts[task.taskType], 0);
    await f.update(task.id, { taskType: updated.taskType }, "root");
    assert.deepEqual(await f.repository.listEvidence(task.id), history, "same-value saves do not duplicate history");
    await f.update(task.id, { taskType: "版本回归", expectedUpdatedAt: task.updatedAt }, "admin", 400);
    const current = await f.read(task.id);
    const append = f.repository.appendEvidence.bind(f.repository);
    f.repository.appendEvidence = async row => { await append(row); throw new Error("history unavailable"); };
    try { await assert.rejects(service.updateCandidate(task.id, { taskType: "版本回归" }, flowActor("admin")), /history unavailable/); }
    finally { f.repository.appendEvidence = append; }
    assert.deepEqual(await f.read(task.id), current);
    assert.deepEqual(await f.repository.listEvidence(task.id), history);
    await f.repository.saveCandidate({ ...current, archivedAt: new Date().toISOString() });
    for (const actor of ["admin", "root"]) await f.update(task.id, { taskType: "版本回归" }, actor, 403);
    const empty = await f.create([]);
    assert.equal((await f.update(empty.id, { taskType: "技术预研" }, "root")).taskType, "技术预研");
    await assert.rejects(service.updateCandidate(empty.id, { taskType: "不存在" as TaskType }, flowActor()), /任务类型无效/);
  } finally { await f.close(); }
});

it("requires new approval after type-only edits while keeping unchanged types and historical report snapshots intact", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create();
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
    const android = await f.generate(task.id, 201, "root", ["home-android"]);
    await f.submit(android.id); const signed = await f.sign(android.id, "admin");
    const ios = await f.generate(task.id, 201, "root", ["home-ios"]); const submitted = await f.submit(ios.id);
    const before = await f.read(task.id);
    const same = await f.update(task.id, { taskType: before.taskType }, "admin");
    assert.deepEqual(same.targetProgress, before.targetProgress);
    const updated = await f.update(task.id, { taskType: "系统兼容", expectedUpdatedAt: same.updatedAt }, "admin");
    for (const targetId of ["home-android", "home-ios"]) {
      assert.equal(updated.targetProgress![targetId]!.releaseState, "report-preparation");
      assert.equal(updated.targetProgress![targetId]!.releaseReportId, undefined);
    }
    assert.deepEqual(updated.targetProgress!["home-server"], before.targetProgress!["home-server"]);
    for (const report of [signed, submitted]) {
      const frozen = (await f.reports.findReport(report.id))!;
      assert.deepEqual(frozen.model, report.model); assert.equal(frozen.fingerprint, report.fingerprint);
    }
    await f.sign(ios.id, "admin", 400); await f.advance(task.id, 400, "admin", "home-android");
    const regenerated = await f.generate(task.id, 201, "root", ["home-android"]);
    assert.equal(regenerated.model.document.testType, "系统兼容");
  } finally { await f.close(); }
});
