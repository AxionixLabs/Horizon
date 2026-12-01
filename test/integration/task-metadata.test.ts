import assert from "node:assert/strict";
import { it } from "node:test";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { recordsFor } from "../../frontend/features/testing/task-detail-model.js";

it("restricts task names and priorities to administrators, preserves history and rejects stale or archived edits", async () => {
  const f = await releaseFlowHttp([], { owner: { ...flowActor("member"), personnelUserId: "owner-user" } });
  try {
    const task = await f.read((await f.create()).id);
    for (const actor of ["owner", "member"]) for (const change of [{ title: "未授权改名" }, { priority: "P0" }]) {
      await f.update(task.id, { ...change, requirement: { source: "text", summary: "不能部分保存" } }, actor, 403);
    }
    for (const change of [{ title: "  " }, { title: 123 }, { title: null }, { priority: "P4" }, { priority: "" }, { priority: null }]) {
      await f.update(task.id, change, "admin", 400);
    }
    assert.deepEqual(await f.read(task.id), task);
    const count = (await f.repository.listEvidence(task.id)).length;
    const updated = await f.update(task.id, { title: "  修正后的任务名称  ", priority: "P0", expectedUpdatedAt: task.updatedAt }, "admin");
    assert.equal(updated.title, "修正后的任务名称"); assert.equal(updated.priority, "P0");
    assert.deepEqual(updated.targetProgress, task.targetProgress);
    const history = await f.repository.listEvidence(task.id);
    assert.equal(history.length, count + 2);
    const names = history.find(row => row.activity?.type === "title")!;
    const priorities = history.find(row => row.activity?.type === "priority")!;
    assert.deepEqual(names.activity, { type: "title", actor: { id: "admin", name: "admin" }, before: task.title, after: updated.title });
    assert.deepEqual(priorities.activity, { type: "priority", actor: { id: "admin", name: "admin" }, before: task.priority, after: "P0" });
    const service = new ReleaseTestingService(f.repository), board = await service.board();
    for (const target of ["", ...task.linkedTargets]) {
      const records = recordsFor(board, updated, target);
      assert.equal(records.find(row => row.id === names.id)?.scope, "整个任务");
      assert.deepEqual(records.find(row => row.id === priorities.id)?.changes, [{ label: "优先级", before: task.priority, after: "P0" }]);
    }
    await f.update(task.id, { title: ` ${updated.title} `, priority: updated.priority }, "root");
    assert.deepEqual(await f.repository.listEvidence(task.id), history, "normalized unchanged fields create no duplicate history");
    await f.update(task.id, { title: "过期覆盖", priority: "P3", expectedUpdatedAt: task.updatedAt }, "admin", 400);
    assert.equal((await f.read(task.id)).title, updated.title);
    const current = await f.read(task.id);
    const append = f.repository.appendEvidence.bind(f.repository);
    f.repository.appendEvidence = async row => { await append(row); throw new Error("history unavailable"); };
    await assert.rejects(service.updateCandidate(task.id, { title: "失败的改名", priority: "P3" }, flowActor("admin")), /history unavailable/);
    f.repository.appendEvidence = append;
    assert.deepEqual(await f.read(task.id), current);
    assert.deepEqual(await f.repository.listEvidence(task.id), history);
    await f.repository.saveCandidate({ ...current, archivedAt: new Date().toISOString() });
    for (const actor of ["admin", "root"]) await f.update(task.id, { title: "归档改名", priority: "P3" }, actor, 403);
    assert.deepEqual(await f.repository.listEvidence(task.id), history);
  } finally { await f.close(); }
});

it("expires pending signatures and releases after metadata edits without rewriting historical reports", async () => {
  const f = await releaseFlowHttp();
  try {
    const task = await f.create();
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
    const android = await f.generate(task.id, 201, "root", ["home-android"]);
    await f.submit(android.id); const signed = await f.sign(android.id, "admin");
    const ios = await f.generate(task.id, 201, "root", ["home-ios"]);
    const submitted = await f.submit(ios.id);
    const before = await f.read(task.id);
    assert.equal(before.targetProgress!["home-android"]!.releaseState, "pending-release");
    assert.equal(before.targetProgress!["home-ios"]!.releaseState, "pending-signature");
    const updated = await f.update(task.id, { title: "已更正名称", priority: "P0", expectedUpdatedAt: before.updatedAt }, "admin");
    for (const id of ["home-android", "home-ios"]) {
      assert.equal(updated.targetProgress![id]!.releaseState, "report-preparation");
      assert.equal(updated.targetProgress![id]!.releaseReportId, undefined);
    }
    assert.deepEqual(updated.targetProgress!["home-server"], before.targetProgress!["home-server"]);
    assert.deepEqual((await f.reports.findReport(android.id))?.model, signed.model);
    assert.deepEqual((await f.reports.findReport(ios.id))?.model, submitted.model);
    await f.sign(ios.id, "admin", 400);
    await f.advance(task.id, 400, "admin", "home-android");
  } finally { await f.close(); }
});
