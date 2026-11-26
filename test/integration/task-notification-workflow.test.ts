import { seedTaskStage } from "../helpers/release-testing-fixture.js";
import { advanceTask } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { taskNotificationText } from "../../src/release-testing/notification-model.js";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import type { PlatformProgress } from "../../src/release-testing/types.js";

it("defaults notification platforms to all active stages, not just the earliest stage", async () => {
  const f = await taskNotificationFixture();
  try {
    await f.tasks.saveTargets([
      ...(await f.repository.listTargets()),
      { id: "macos", name: "Neewer Home", kind: "pc", platform: "macos", enabled: true },
      { id: "windows", name: "Neewer Home", kind: "pc", platform: "windows", enabled: true },
    ]);
    await f.tasks.updateCandidate(f.task.id, { linkedTargets: ["android", "ios", "macos", "windows"] });
    const candidate = (await f.repository.findCandidate(f.task.id))!;
    for (const targetId of ["android", "ios"]) {
      candidate.targetProgress![targetId]!.currentProgress = "pre-release-running";
      candidate.targetProgress![targetId]!.progressStatus = "in-progress";
      candidate.targetProgress![targetId]!.progressPercent = 40;
    }
    for (const targetId of ["macos", "windows"]) {
      candidate.targetProgress![targetId]!.currentProgress = "test-running";
      candidate.targetProgress![targetId]!.progressStatus = "in-progress";
      candidate.targetProgress![targetId]!.progressPercent = 60;
    }
    await f.repository.saveCandidate(candidate);
    const preview = await f.service.preview(f.task.id);
    assert.deepEqual(preview.platforms.map(platform => platform.id), ["android", "ios", "macos", "windows"]);
    assert.deepEqual(preview.selectedPlatformIds, ["android", "ios", "macos", "windows"]);
    candidate.targetProgress!.android!.currentProgress = "to-submit";
    candidate.targetProgress!.ios!.currentProgress = "release-flow";
    candidate.targetProgress!.ios!.releaseState = "launched";
    await f.repository.saveCandidate(candidate);
    assert.deepEqual((await f.service.preview(f.task.id)).selectedPlatformIds, ["macos", "windows"]);
  } finally { await f.delivery.close(); }
});

it("includes paused/completed testing and unsigned/signed release stages, while keeping an empty range empty", async () => {
  const f = await taskNotificationFixture();
  const states: [Partial<PlatformProgress>, boolean][] = [
    [{ currentProgress: "to-submit" }, false],
    [{ currentProgress: "test-ready" }, true],
    [{ currentProgress: "test-running", progressStatus: "paused" }, true],
    [{ currentProgress: "pre-release-running", progressStatus: "blocked" }, true],
    [{ currentProgress: "install-running", progressStatus: "completed" }, true],
    [{ currentProgress: "release-flow", releaseState: "pending-signature" }, true],
    [{ currentProgress: "release-flow", releaseState: "pending-release" }, true],
    [{ currentProgress: "release-flow", releaseState: "launched" }, false],
  ];
  try {
    for (const [state, selected] of states) {
      const candidate = (await f.repository.findCandidate(f.task.id))!;
      for (const progress of Object.values(candidate.targetProgress!)) Object.assign(progress, state);
      await f.repository.saveCandidate(candidate);
      const preview = await f.service.preview(f.task.id);
      assert.deepEqual(preview.selectedPlatformIds, selected ? ["android", "ios"] : [], JSON.stringify(state));
      assert.equal(preview.platforms.length, 2, "excluded defaults remain available for manual selection");
    }
    assert.equal(f.messages.length, 0);
  } finally { await f.delivery.close(); }
});

it("notifies stage completion, next environments and release readiness from the actual task gates", async () => {
  const f = await taskNotificationFixture();
  const actor = { id: "admin", name: "管理员" };
  const send = async (platformIds = ["android", "ios"]) => {
    const preview = await f.service.preview(f.task.id);
    const receipt = await f.service.send(f.task.id, { requestId: randomUUID(), revision: preview.revision, personIds: preview.selectedPersonIds, platformIds, note: "" }, actor);
    return { receipt, body: taskNotificationText(receipt.content).body, message: f.messages.at(-1)! };
  };
  const complete = async () => {
    for (const targetId of ["android", "ios"]) await f.tasks.updateCandidate(f.task.id, { targetId, progressStatus: "completed", blockers: [] });
  };
  try {
    const partial = await send(["android"]);
    assert.match(partial.body, /Android · 测试环境已完成 · 100%/);
    assert.match(partial.body, /当前阶段的所有平台都完成后才能整体推进/);
    assert.doesNotMatch(partial.body, /可推进至|可发布/);
    assert.equal((partial.message.markdown.match(/^---$/gm) ?? []).length, 2);
    assert.deepEqual(partial.message.atUserIds, ["dd-owner", "dd-support", "dd-related"]);

    await complete();
    const tested = await send();
    assert.equal(tested.receipt.content.platforms.every(platform => platform.guidance === "可推进至预发环境"), true);
    assert.match(tested.message.markdown, /Android · 测试环境已完成 · 100%\n可推进至预发环境/);
    await advanceTask(f.tasks, f.task.id, {});
    assert.equal((await f.service.preview(f.task.id)).platforms.every(platform => platform.summary === "预发环境进行中"), true);
    const history = await f.service.history(f.task.id);
    assert.equal(taskNotificationText(history.find(record => record.id === tested.receipt.id)!.content).body, tested.body, "saved guidance stays frozen after advancing");

    await complete();
    const staging = await send();
    assert.match(staging.body, /预发环境已完成 · 100%\n可推进至内测/);
    await advanceTask(f.tasks, f.task.id, {});
    await complete();
    const internal = await send();
    assert.match(internal.body, /内测已完成 · 100%\n可生成测试报告，进入签发/);
    assert.doesNotMatch(internal.body, /可发布/);
    await advanceTask(f.tasks, f.task.id, {});
    const unsigned = await send();
    assert.match(unsigned.body, /内测完成，待签发\n等待管理员或超管签发测试报告/);
    assert.doesNotMatch(unsigned.body, /可发布|100%/);

    const signed = (await f.repository.findCandidate(f.task.id))!;
    signed.releaseState = "pending-release";
    for (const progress of Object.values(signed.targetProgress!)) progress.releaseState = "pending-release";
    await f.repository.saveCandidate(signed);
    const ready = await send();
    assert.match(ready.body, /待发布\n测试通过，可发布/);
    await advanceTask(f.tasks, f.task.id, {});
    const launched = await send();
    assert.match(launched.body, /Android · 已上线/);
    assert.doesNotMatch(launched.body, /可发布|可推进|待签发|待发布/);

    const updated = await seedTaskStage(f.repository, f.task.id, "to-submit");
    assert.equal((await f.service.preview(updated.id)).platforms[0]!.guidance, "等待提交测试");
    await advanceTask(f.tasks, f.task.id, {});
    assert.equal((await f.service.preview(updated.id)).platforms[0]!.guidance, "等待开始测试环境验证");
  } finally { await f.delivery.close(); }
});

it("keeps blocked, paused, mixed and incomplete platform states out of ready-to-advance copy", async () => {
  const f = await taskNotificationFixture();
  try {
    await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "blocked", blockers: ["登录问题待修复"] });
    const blocked = await f.service.preview(f.task.id);
    assert.equal(blocked.platforms[1]!.summary, "测试环境待修复");
    assert.match(blocked.platforms[1]!.guidance!, /暂无法推进/);
    assert.match(blocked.platforms[0]!.guidance!, /待修复项/);
    await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "paused", blockers: ["插入需求"] });
    const paused = await f.service.preview(f.task.id);
    assert.equal(paused.platforms[1]!.summary, "测试环境已暂停");
    assert.match(paused.platforms[1]!.guidance!, /恢复测试/);
    assert.match(paused.platforms[0]!.guidance!, /已暂停/);
    await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "completed" });
    assert.match((await f.service.preview(f.task.id)).platforms[1]!.guidance!, /仍有阻塞说明/);
    assert.match((await f.service.preview(f.task.id)).platforms[0]!.guidance!, /仍有阻塞说明/);

    const mixed = (await f.repository.findCandidate(f.task.id))!;
    mixed.targetProgress!.ios!.currentProgress = "pre-release-running";
    mixed.targetProgress!.ios!.blockers = [];
    await f.repository.saveCandidate(mixed);
    const ahead = await f.service.preview(f.task.id);
    assert.equal(ahead.platforms[0]!.guidance, "可推进至预发环境");
    assert.equal(ahead.platforms[1]!.summary, "预发环境已完成");
    assert.equal(ahead.platforms[1]!.guidance, "等待其他平台完成前序阶段");
    mixed.targetProgress!.ios!.currentProgress = "release-flow";
    mixed.targetProgress!.ios!.releaseState = "pending-release";
    await f.repository.saveCandidate(mixed);
    assert.equal((await f.service.preview(f.task.id)).platforms[1]!.guidance, "等待其他平台完成发布前流程");
    delete mixed.targetProgress!.ios;
    await f.repository.saveCandidate(mixed);
    assert.match((await f.service.preview(f.task.id)).platforms[0]!.guidance!, /数据不完整/);
    assert.equal(f.messages.length, 0);
  } finally { await f.delivery.close(); }
});
