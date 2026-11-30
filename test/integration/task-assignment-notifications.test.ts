import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { AssignmentNotificationService } from "../../src/release-testing/assignment-service.js";
import { assignmentNotificationRules } from "../../src/release-testing/assignment-rules.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { assignmentFixture, assignmentActor } from "../helpers/assignment-fixture.js";
import { loadReleaseTestingConfig } from "../../src/release-testing/config.js";

it("never sends on saving, previews without side effects, and manually routes to all three business groups", async () => {
  const f = await assignmentFixture();
  try {
    const tasks = [];
    for (const project of [f.appProject, f.webProject, f.productivityProject]) tasks.push(await f.create(project.id));
    await f.tasks.updateCandidate(tasks[0]!.id, { plannedCompletionDate: "2026-12-15" }, assignmentActor);
    await f.assignments.flush(); assert.equal(f.messages.length, 0);
    for (const task of tasks) {
      assert.equal((await f.assignments.status(task.id)).current?.status, "ready");
      const before = await f.repository.findCandidate(task.id);
      await f.assignments.preview(task.id, assignmentActor);
      assert.deepEqual(await f.repository.findCandidate(task.id), before);
      await f.notify(task.id);
      assert.equal((await f.repository.findCandidate(task.id))!.updatedAt, before!.updatedAt, "notification does not dirty the task form revision");
    }
    assert.deepEqual(f.messages.map(value => value.channel), ["dingtalk-astra-qa-app", "dingtalk-astra-qa-web", "dingtalk"]);
    for (const [index, { message }] of f.messages.entries()) {
      assert.deepEqual(message.atUserIds, ["dd-owner"]); assert.equal(message.atAll, false);
      assert.doesNotMatch(message.markdown, /预计|2026-12-15|@dd-support|@所有人/);
      assert.match(message.markdown, /通知人：派发管理员/);
      assert.equal(message.actions?.length, 1); assert.equal(message.actions[0]!.title, "查看任务");
      const url = new URL(message.actions[0]!.url); assert.equal(url.searchParams.get("task"), tasks[index]!.id); assert.equal(url.hash, "#tasks");
      assert.equal((await f.assignments.status(tasks[index]!.id)).current?.status, "sent");
    }
    await f.updateOwner(tasks[0]!.id, "next"); await f.assignments.flush(); assert.equal(f.messages.length, 3);
    await f.notify(tasks[0]!.id);
    assert.deepEqual(f.messages.at(-1)!.message.atUserIds, ["dd-next"]);
    assert.match(f.messages.at(-1)!.message.markdown, /肖强 → 张三/);
  } finally { await f.delivery.close(); }
});

it("requires a saved owner and administrator, rejects stale previews, and allows deliberate resend without duplicating confirmations", async () => {
  const f = await assignmentFixture();
  try {
    const empty = await f.create(f.appProject.id, "");
    await assert.rejects(f.assignments.preview(empty.id, assignmentActor), /主责/);
    const task = await f.create();
    const member = { id: "member", roles: ["member"], personnelUserId: "dd-owner" };
    await assert.rejects(f.assignments.preview(task.id, member), /管理员/);
    const old = await f.assignments.preview(task.id, assignmentActor);
    await f.updateOwner(task.id, "next");
    await assert.rejects(f.assignments.send(task.id, { requestId: randomUUID(), revision: old.revision }, assignmentActor), /已变化/);
    const input = { requestId: randomUUID(), revision: (await f.assignments.preview(task.id, assignmentActor)).revision };
    await assert.rejects(f.assignments.send(task.id, input, member), /管理员/);
    const [first, duplicate] = await Promise.all([f.assignments.send(task.id, input, assignmentActor), f.assignments.send(task.id, input, assignmentActor)]);
    assert.equal(first.id, duplicate.id); assert.equal(f.messages.length, 1);
    await assert.rejects(f.assignments.send(task.id, input, { ...assignmentActor, id: "other" }), /不属于/);
    const renamed = await f.assignments.preview(task.id, assignmentActor);
    await f.tasks.updateCandidate(task.id, { title: "任务已更新" }, assignmentActor);
    await assert.rejects(f.assignments.send(task.id, { requestId: randomUUID(), revision: renamed.revision }, assignmentActor), /已变化/);
    const rerouted = await f.assignments.preview(task.id, assignmentActor);
    await f.repository.saveProject({ ...f.appProject, business: "web" });
    await assert.rejects(f.assignments.send(task.id, { requestId: randomUUID(), revision: rerouted.revision }, assignmentActor), /已变化/);
    await f.notify(task.id); assert.equal(f.messages.length, 2);
    assert.equal(f.messages[1]!.channel, "dingtalk-astra-qa-web");
    assert.equal((await f.assignments.status(task.id)).history.length, 2);
    // A late repeat still returns its original receipt, even after a later notification or reassignment.
    assert.equal((await f.assignments.send(task.id, input, assignmentActor)).id, first.id);
    await f.updateOwner(task.id, "");
    assert.equal((await f.assignments.send(task.id, input, assignmentActor)).id, first.id);
    assert.equal(f.messages.length, 2);
  } finally { await f.delivery.close(); }
});

it("preserves assignments and frozen messages after failure, retries only current notifications, and respects the switch", async () => {
  const f = await assignmentFixture();
  try {
    const task = await f.create(); f.setFailure(true);
    const failed = await f.notify(task.id);
    assert.equal(failed.status, "failed"); assert(failed.canRetry);
    assert.doesNotMatch(JSON.stringify(failed), /private-upstream-error/);
    assert.equal((await f.repository.findCandidate(task.id))!.assignees!.ownerId, "owner");
    await f.tasks.updateCandidate(task.id, { title: "新标题" }, assignmentActor);
    f.setFailure(false);
    const result = await f.assignments.retry(task.id, failed.id, assignmentActor);
    assert.equal(result.current!.id, failed.id); assert.equal(result.current!.status, "sent"); assert.equal(result.history.length, 1);
    assert.match(f.messages[0]!.message.markdown, /FX100/); assert.doesNotMatch(f.messages[0]!.message.markdown, /新标题/);
    await assert.rejects(f.assignments.retry(task.id, failed.id, assignmentActor), /仅失败/);
    await f.updateOwner(task.id, "next");
    await assert.rejects(f.assignments.retry(task.id, failed.id, assignmentActor), /已变化/);
    const disabled = new AssignmentNotificationService(f.repository, f.notifications, async () => { throw Error("should not publish"); }, false, id => f.delivery.retry(id), f.config.publicUrl);
    assert.equal((await disabled.preview(task.id, assignmentActor)).enabled, false);
    await assert.rejects(f.notify(task.id, disabled), /未启用/); await disabled.flush();
  } finally { await f.delivery.close(); }
});

it("recovers only confirmed intents and skips old queued messages after A → B → A reassignment", async () => {
  const f = await assignmentFixture();
  try {
    const task = await f.create();
    const queued: ReturnType<NotificationRuleEngine["evaluate"]> = [];
    const engine = new NotificationRuleEngine(assignmentNotificationRules());
    const producer = () => new AssignmentNotificationService(f.repository, f.notifications, async event => {
      const notifications = await f.notifications.saveTasks(engine.evaluate(event)); queued.push(...notifications);
      await f.notifications.recordQueueResults(notifications.map(item => ({ taskId: item.id, channel: item.channel, status: "queued", recordedAt: new Date().toISOString() })));
    }, true, id => f.delivery.retry(id), f.config.publicUrl);
    await producer().flush(); assert.equal(queued.length, 0);
    await f.notify(task.id, producer()); assert.equal((await f.assignments.status(task.id)).current!.status, "queued");
    await assert.rejects(f.notify(task.id, producer()), /正在发送/);
    const old = queued[0]!;
    await f.updateOwner(task.id, "next");
    assert.equal((await f.center.deliver(old)).status, "skipped"); assert.equal(f.messages.length, 0);
    await producer().flush(); assert.equal(queued.length, 1);
    await f.notify(task.id, producer());
    await f.updateOwner(task.id, "");
    assert.equal((await f.center.deliver(queued[1]!)).status, "skipped");
    await f.updateOwner(task.id, "owner"); await f.notify(task.id, producer());
    assert.equal((await f.center.deliver(old)).status, "skipped");
    assert.equal((await f.center.deliver(queued[2]!)).status, "sent");
    const saved = (await f.repository.findCandidate(task.id))!; saved.assignmentNotice!.state = "confirmed"; await f.repository.saveCandidate(saved);
    await producer().flush(); assert.equal(queued.length, 3);
    await f.repository.savePersonnel((await f.repository.listPersonnel()).map(person => ({ ...person, enabled: false })));
    assert.equal((await f.center.deliver(queued[2]!)).status, "skipped");
    // Simulate publication unavailable after the explicit confirmation was persisted.
    await f.repository.savePersonnel((await f.repository.listPersonnel()).map(person => ({ ...person, enabled: true })));
    const another = await f.create();
    const unavailable = new AssignmentNotificationService(f.repository, f.notifications, async () => { throw Error("offline"); }, true, id => f.delivery.retry(id), f.config.publicUrl);
    assert.equal((await f.notify(another.id, unavailable)).status, "pending");
    await producer().flush(); assert.equal(queued.length, 4);
  } finally { await f.delivery.close(); }
});

it("validates manual assignment notification configuration", () => {
  assert.throws(() => loadReleaseTestingConfig({ TASK_ASSIGNMENT_NOTIFICATION_ENABLED: "yes" }));
  assert.throws(() => loadReleaseTestingConfig({ TASK_ASSIGNMENT_NOTIFICATION_ENABLED: "true" }));
  assert.equal(loadReleaseTestingConfig({ TASK_ASSIGNMENT_NOTIFICATION_ENABLED: "true", TASK_NOTIFICATION_PUBLIC_URL: "https://relay.test/management" }).assignmentNotifications!.enabled, true);
});
