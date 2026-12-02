import assert from "node:assert/strict";
import { it } from "node:test";
import { assignmentFixture, assignmentActor } from "../helpers/assignment-fixture.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { recordsFor } from "../../frontend/features/testing/task-detail-model.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { PersonalTaskFacts } from "../../src/work-facts/task-activity.js";

it("persists each changed progress save, pause reason and owner as immutable, platform-scoped history", async () => {
  const f = await assignmentFixture();
  try {
    const task = await f.create();
    await prepareTaskStage(f.tasks, task.id, { progress: "test-running" });
    const initial = (await f.repository.listEvidence(task.id)).length;
    const owner = { id: "owner-account", displayName: "肖强", roles: ["member"], personnelUserId: "dd-owner" };
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 35 }, owner);
    const progress = (await f.repository.listEvidence(task.id))[0]!;
    assert.equal(progress.title, "测试进度更新"); assert.equal(progress.targetId, "android");
    assert.equal(progress.activity!.actor.name, "肖强");
    assert.deepEqual(progress.activity!.workAttribution, { personnelId: "owner", userId: "dd-owner", participation: "owner" });
    assert(progress.activity?.type === "progress"); assert.equal(progress.activity.before.percent, 0); assert.equal(progress.activity.after.percent, 35);
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressStatus: "paused", blockers: ["等待设备"] }, owner);
    await f.tasks.updateCandidate(task.id, { targetId: "android", blockers: ["等待固件"] }, owner);
    await f.tasks.updateCandidate(task.id, { targetId: "android", blockers: [" 等待固件 ", "等待固件"], progressPercent: 35, progressStatus: "paused" }, owner);
    assert.equal((await f.repository.listEvidence(task.id)).length, initial + 3, "unchanged normalized saves do not duplicate history");
    const reason = (await f.repository.listEvidence(task.id))[0]!;
    assert(reason.activity?.type === "progress");
    assert.deepEqual(reason.activity.before.blockers, ["等待设备"]); assert.deepEqual(reason.activity.after.blockers, ["等待固件"]);
    const changed = await f.updateOwner(task.id, "next");
    assert.equal(changed.targetProgress!.android!.progressStatus, "paused");
    assert.deepEqual(changed.targetProgress!.android!.blockers, ["等待固件"]);
    const assignment = (await f.repository.listEvidence(task.id))[0]!;
    assert.equal(assignment.targetId, undefined); assert.equal(assignment.title, "更换主责");
    assert(assignment.activity?.type === "owner"); assert.equal(assignment.activity.before.name, "肖强"); assert.equal(assignment.activity.after.name, "张三");
    await f.assignments.flush(); assert.equal(f.messages.length, 0, "assignments leave history without notifying");
    const restarted = new ReleaseTestingService(f.repository);
    await restarted.updateCandidate(task.id, { targetId: "android", progressStatus: "in-progress", blockers: [] }, assignmentActor);
    const rows = await f.repository.listEvidence(task.id);
    assert.equal(rows[0]!.title, "结束暂停");
    assert.deepEqual(rows.find(row => row.id === reason.id), reason, "later changes cannot rewrite the previous reason");
    assert.equal((await f.repository.findCandidate(task.id))!.evidenceCount, 0, "operation history does not fabricate execution evidence");
    const board = await restarted.board(), stored = board.candidates.find(value => value.id === task.id)!;
    const android = recordsFor(board, stored, "android"), ios = recordsFor(board, stored, "ios");
    assert(android.some(row => row.id === progress.id)); assert(!ios.some(row => row.id === progress.id));
    assert(android.some(row => row.id === assignment.id)); assert(ios.some(row => row.id === assignment.id));
    assert.equal(android[0]!.title, "结束暂停");
    assert(android.every((row, index) => !index || row.date! <= android[index - 1]!.date!));
    const revision = stored.updatedAt;
    await restarted.updateCandidate(task.id, { targetId: "android", progressPercent: 50 }, assignmentActor);
    const count = (await f.repository.listEvidence(task.id)).length;
    await assert.rejects(restarted.updateCandidate(task.id, { expectedUpdatedAt: revision, targetId: "android", progressPercent: 60 }, assignmentActor), /已被更新/);
    await assert.rejects(restarted.updateCandidate(task.id, { targetId: "android", progressPercent: 60 }, owner), /主责/);
    assert.equal((await f.repository.listEvidence(task.id)).length, count);
  } finally { await f.delivery.close(); }
});

it("freezes actor participation at the operation and excludes earlier delegated edits after assignment", async () => {
  const f = await assignmentFixture();
  try {
    const task = await f.create(); await prepareTaskStage(f.tasks, task.id, { progress: "test-running" });
    const actor = { id: "admin-next", displayName: "张三", roles: ["admin"], personnelUserId: "dd-next" };
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 20 }, actor);
    const delegated = (await f.repository.listEvidence(task.id))[0]!;
    assert.equal(delegated.activity!.workAttribution, null);
    await f.updateOwner(task.id, "next");
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 40 }, actor);
    const owned = (await f.repository.listEvidence(task.id))[0]!;
    assert.deepEqual(owned.activity!.workAttribution, { personnelId: "next", userId: "dd-next", participation: "owner" });
    const facts = new PersonalTaskFacts(f.repository);
    assert.deepEqual((await facts.read(actor, "1900-01-01T00:00:00.000Z", "9999-01-01T00:00:00.000Z")).map(fact => fact.id), [owned.id]);
    const support = { id: "admin-support", roles: ["admin"], personnelUserId: "dd-support" };
    await f.tasks.updateCandidate(task.id, { targetId: "ios", progressPercent: 30 }, support);
    const supported = (await f.repository.listEvidence(task.id))[0]!;
    assert.deepEqual(supported.activity!.workAttribution, { personnelId: "support", userId: "dd-support", participation: "support" });
    assert.deepEqual((await facts.read(support, "1900-01-01T00:00:00.000Z", "9999-01-01T00:00:00.000Z")).map(fact => fact.id), [supported.id]);
    assert.equal((await f.repository.listEvidence(task.id)).find(entry => entry.id === delegated.id)!.activity!.workAttribution, null);
  } finally { await f.delivery.close(); }
});

it("records development progress and stage advances, and rolls back both task and history on persistence failure", async () => {
  const f = await assignmentFixture();
  try {
    await f.repository.saveProject({ ...f.productivityProject, targets: ["android"] });
    const task = await f.create(f.productivityProject.id);
    const advanced = await f.tasks.advanceCandidate(task.id, { targetId: "android", expectedUpdatedAt: task.updatedAt }, assignmentActor);
    const advancement = (await f.repository.listEvidence(task.id))[0]!;
    assert.equal(advancement.title, "推进阶段"); assert.equal(advancement.activity!.actor.name, "派发管理员");
    assert(advancement.activity?.type === "advance"); assert.equal(advancement.activity.after.stage, "development-running");
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 60 }, assignmentActor);
    assert.equal((await f.repository.listEvidence(task.id))[0]!.title, "开发进度更新");
    const before = await f.repository.findCandidate(task.id), history = await f.repository.listEvidence(task.id);
    const append = f.repository.appendEvidence.bind(f.repository);
    f.repository.appendEvidence = async evidence => { await append(evidence); throw Error("storage failed"); };
    await assert.rejects(f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 70 }, assignmentActor), /storage failed/);
    assert.deepEqual(await f.repository.findCandidate(task.id), before);
    assert.deepEqual(await f.repository.listEvidence(task.id), history);
    const candidates = await f.repository.listCandidates();
    await assert.rejects(f.create(), /storage failed/);
    assert.deepEqual(await f.repository.listCandidates(), candidates, "creation and first assignment history share a transaction");
    f.repository.appendEvidence = append;
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 100 }, assignmentActor);
    const complete = (await f.repository.findCandidate(task.id))!;
    await f.tasks.advanceCandidate(task.id, { targetId: "android", expectedUpdatedAt: complete.updatedAt }, assignmentActor);
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressPercent: 20 }, assignmentActor);
    assert.equal((await f.repository.listEvidence(task.id))[0]!.title, "自测进度更新");
    assert.equal(advanced.targetProgress!.android!.currentProgress, "development-running");
  } finally { await f.delivery.close(); }
});

it("freezes paused reasons in reassignment notifications while preserving their earlier activity snapshots", async () => {
  const f = await assignmentFixture();
  try {
    const task = await f.create();
    await prepareTaskStage(f.tasks, task.id, { progress: "test-running" });
    await f.tasks.updateCandidate(task.id, { targetId: "android", progressStatus: "paused", blockers: ["设备未到位"] }, assignmentActor);
    await f.updateOwner(task.id, "next");
    await f.notify(task.id);
    await f.tasks.updateCandidate(task.id, { targetId: "android", blockers: ["正在协调设备"] }, assignmentActor);
    await f.assignments.flush();
    assert.equal(f.messages.length, 1);
    assert.match(f.messages[0]!.message.markdown, /Android · 已暂停：设备未到位/);
    assert.doesNotMatch(f.messages[0]!.message.markdown, /正在协调设备|预计/);
    assert.deepEqual(f.messages[0]!.message.atUserIds, ["dd-next"]);
  } finally { await f.delivery.close(); }
});
