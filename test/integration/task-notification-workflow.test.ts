import { prepareTaskStage, seedTaskStage } from "../helpers/release-testing-fixture.js";
import { advanceTask } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { taskNotificationActions, taskNotificationText } from "../../src/release-testing/notification-model.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { reportDeletionVersion } from "../../src/test-reports/report-list.js";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import type { PlatformProgress } from "../../src/release-testing/types.js";

it("defaults to every task platform in configured order across mixed stages, including waiting and launched", async () => {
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
    assert.deepEqual((await f.service.preview(f.task.id)).selectedPlatformIds, ["android", "ios", "macos", "windows"]);
  } finally { await f.delivery.close(); }
});

it("selects all task platforms by default at every workflow stage without sending", async () => {
  const f = await taskNotificationFixture();
  const states: Partial<PlatformProgress>[] = [
    { currentProgress: "to-submit" },
    { currentProgress: "test-ready" },
    { currentProgress: "test-running", progressStatus: "paused" },
    { currentProgress: "pre-release-running", progressStatus: "blocked" },
    { currentProgress: "install-running", progressStatus: "completed" },
    { currentProgress: "release-flow", releaseState: "pending-signature" },
    { currentProgress: "release-flow", releaseState: "pending-release" },
    { currentProgress: "release-flow", releaseState: "launched" },
  ];
  try {
    for (const state of states) {
      const candidate = (await f.repository.findCandidate(f.task.id))!;
      for (const progress of Object.values(candidate.targetProgress!)) Object.assign(progress, state);
      await f.repository.saveCandidate(candidate);
      const preview = await f.service.preview(f.task.id);
      assert.deepEqual(preview.selectedPlatformIds, ["android", "ios"], JSON.stringify(state));
      assert.equal(preview.platforms.length, 2);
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
    assert.match(partial.body, /Android · 测试环境 · 已完成 100%/);
    assert.match(partial.body, /可推进至预发环境/);
    assert.doesNotMatch(partial.body, /等待其他平台|可发布/);
    assert.equal((partial.message.markdown.match(/^---$/gm) ?? []).length, 2);
    assert.deepEqual(partial.message.atUserIds, ["dd-owner", "dd-support", "dd-related"]);

    await complete();
    const tested = await send();
    assert.equal(tested.receipt.content.platforms.every(platform => platform.guidance === "可推进至预发环境"), true);
    assert.match(tested.message.markdown, /Android · 测试环境 · 已完成 100% → 可推进至预发环境/);
    await advanceTask(f.tasks, f.task.id, {});
    assert.equal((await f.service.preview(f.task.id)).platforms.every(platform => platform.summary === "预发环境 · 进行中"), true);
    const history = await f.service.history(f.task.id);
    assert.equal(taskNotificationText(history.find(record => record.id === tested.receipt.id)!.content).body, tested.body, "saved guidance stays frozen after advancing");

    await complete();
    const staging = await send();
    assert.match(staging.body, /预发环境 · 已完成 100% → 可推进至内测/);
    await advanceTask(f.tasks, f.task.id, {});
    await complete();
    const internal = await send();
    assert.match(internal.body, /内测 · 已完成 100% → 可完成内测并准备报告/);
    assert.doesNotMatch(internal.body, /可发布/);
    await advanceTask(f.tasks, f.task.id, {});
    const unsigned = await send();
    assert.match(unsigned.body, /报告准备 → 主责确认报告后申请签发/);
    assert.doesNotMatch(unsigned.body, /可发布|100%/);

    const reports = new TestReportService(f.reports, f.repository, { baseUrl: "https://zentao.test/", bugs: async () => [] });
    const unsignedPreview = await f.service.preview(f.task.id);
    const report = await reports.generate(f.task.id, undefined, undefined, { roles: ["member"], personnelUserId: "dd-owner" });
    assert.equal((await f.service.preview(f.task.id)).platforms.some(platform => platform.report), false, "generation alone never exposes a signed report link");
    await reports.changeApplication(report.id, "submit", 0, { id: "owner", roles: ["member"], personnelUserId: "dd-owner" });
    await reports.sign(report.id, { id: "admin", roles: ["admin"] }, 1);
    await assert.rejects(f.service.send(f.task.id, { requestId: randomUUID(), revision: unsignedPreview.revision, personIds: [], platformIds: ["android"], note: "" }, actor), /已变化/);
    const ready = await send();
    assert.match(ready.body, /待发布 → 测试通过，可发布/);
    assert.deepEqual(ready.message.actions, [{ title: "查看任务", url: ready.receipt.content.taskUrl, openIn: "browser" },
      { title: "查看测试报告", url: `http://relay.test/api/v1/test-reports/${report.id}/page`, openIn: "browser" }]);
    assert.deepEqual(taskNotificationActions(ready.receipt.content), ready.message.actions, "preview and delivered actions agree and deduplicate a shared report");
    await advanceTask(f.tasks, f.task.id, {});
    const launched = await send();
    assert.match(launched.body, /Android · 已上线/);
    assert.doesNotMatch(launched.body, /可发布|可推进|待签发|待发布/);
    assert.deepEqual(launched.message.actions, ready.message.actions, "the signed report stays accessible after launch");
    await reports.deleteReport(report.id, reportDeletionVersion((await f.reports.findReport(report.id))!), { id: "root", roles: ["super_admin"] });
    assert.equal((await f.service.preview(f.task.id)).platforms.some(platform => platform.report), false, "deleted reports are not offered in new notifications, even after launch");
    assert.deepEqual(taskNotificationActions((await f.service.history(f.task.id)).find(item => item.id === ready.receipt.id)!.content), ready.message.actions, "historical notifications retain the original links");

    const updated = await seedTaskStage(f.repository, f.task.id, "to-submit");
    assert.equal((await f.service.preview(updated.id)).platforms[0]!.summary, "待提测");
    await advanceTask(f.tasks, f.task.id, {});
    assert.equal((await f.service.preview(updated.id)).platforms[0]!.summary, "待测试");
  } finally { await f.delivery.close(); }
});

it("keeps blocked, paused, mixed and incomplete platform states out of ready-to-advance copy", async () => {
  const f = await taskNotificationFixture();
  try {
    await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "blocked", blockers: ["登录问题待修复"] });
    const blocked = await f.service.preview(f.task.id);
    assert.equal(blocked.platforms[1]!.summary, "测试环境 · 待修复");
    assert.match(blocked.platforms[1]!.guidance!, /暂无法推进/);
    assert.equal((await f.service.preview(f.task.id)).platforms[0]!.guidance, "可推进至预发环境");
    await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "paused", blockers: ["插入需求"] });
    const paused = await f.service.preview(f.task.id);
    assert.equal(paused.platforms[1]!.summary, "测试环境 · 已暂停");
    assert.match(paused.platforms[1]!.guidance!, /恢复测试/);
    assert.equal((await f.service.preview(f.task.id)).platforms[0]!.guidance, "可推进至预发环境");
    await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "completed" });
    assert.match((await f.service.preview(f.task.id)).platforms[1]!.guidance!, /阻塞说明/);
    assert.equal((await f.service.preview(f.task.id)).platforms[0]!.guidance, "可推进至预发环境");

    const mixed = (await f.repository.findCandidate(f.task.id))!;
    mixed.targetProgress!.ios!.currentProgress = "pre-release-running";
    mixed.targetProgress!.ios!.blockers = [];
    await f.repository.saveCandidate(mixed);
    const ahead = await f.service.preview(f.task.id);
    assert.equal(ahead.platforms[0]!.guidance, "可推进至预发环境");
    assert.equal(ahead.platforms[1]!.summary, "预发环境 · 已完成");
    assert.equal(ahead.platforms[1]!.guidance, "可推进至内测");
    mixed.targetProgress!.ios!.currentProgress = "release-flow";
    mixed.targetProgress!.ios!.releaseState = "pending-release";
    await f.repository.saveCandidate(mixed);
    assert.equal((await f.service.preview(f.task.id)).platforms[1]!.guidance, "测试通过，可发布");
    delete mixed.targetProgress!.ios;
    await f.repository.saveCandidate(mixed);
    assert.equal((await f.service.preview(f.task.id)).platforms[0]!.guidance, "可推进至预发环境");
    assert.equal((await f.service.preview(f.task.id)).platforms[1]!.summary, "进度待确认");
    assert.equal(f.messages.length, 0);
  } finally { await f.delivery.close(); }
});

it("links only selected platforms' signed reports and drops revoked signatures", async () => {
  const f = await taskNotificationFixture();
  try {
    await prepareTaskStage(f.tasks, f.task.id, { progress: "release-flow" });
    const reports = new TestReportService(f.reports, f.repository, { baseUrl: "https://zentao.test/", bugs: async () => [] });
    for (const targetId of ["android", "ios"]) {
      const report = await reports.generate(f.task.id, undefined, [targetId], { roles: ["member"], personnelUserId: "dd-owner" });
      await reports.changeApplication(report.id, "submit", 0, { id: "owner", roles: ["member"], personnelUserId: "dd-owner" });
    await reports.sign(report.id, { id: "admin", roles: ["admin"] }, 1);
    }
    const preview = await f.service.preview(f.task.id);
    const content = { ...preview, recipients: [], note: "", sender: "管理员" };
    assert.deepEqual(taskNotificationActions(content).map(action => action.title), ["查看任务", "查看 Android 报告", "查看 iOS 报告"]);
    assert.deepEqual(taskNotificationActions({ ...content, platforms: [preview.platforms[1]!] }).map(action => action.url), [preview.taskUrl, preview.platforms[1]!.report!.url]);
    await f.tasks.updateCandidate(f.task.id, { testing: { ios: { content: "变更测试内容" } } });
    const changed = await f.service.preview(f.task.id);
    assert.equal(changed.platforms[0]!.report!.id, preview.platforms[0]!.report!.id);
    assert.equal(changed.platforms[1]!.report, undefined);
    assert.notEqual(changed.revision, preview.revision);
  } finally { await f.delivery.close(); }
});
