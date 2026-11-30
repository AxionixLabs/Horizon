import assert from "node:assert/strict";
import { it } from "node:test";
import { AssignmentNotificationService } from "../../src/release-testing/assignment-service.js";
import { assignmentNotificationRules } from "../../src/release-testing/assignment-rules.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { assignmentFixture, assignmentActor, assignmentPeople } from "../helpers/assignment-fixture.js";
import { loadReleaseTestingConfig } from "../../src/release-testing/config.js";
import { parseTaskCreate } from "../../src/release-testing/task-payload.js";

it("routes assignment cards by project business, mentions only the owner, and excludes deadlines", async () => {
  const f = await assignmentFixture();
  try {
    const tasks = [];
    for (const project of [f.appProject, f.webProject, f.productivityProject]) tasks.push(await f.create(project.id));
    await f.tasks.updateCandidate(tasks[0]!.id, { plannedCompletionDate: "2026-12-15" }, assignmentActor);
    await f.assignments.flush();
    assert.deepEqual(f.messages.map(value => value.channel), ["dingtalk-astra-qa-app", "dingtalk-astra-qa-web", "dingtalk"]);
    for (const [index, { message }] of f.messages.entries()) {
      assert.deepEqual(message.atUserIds, ["dd-owner"]); assert.equal(message.atAll, false);
      assert.doesNotMatch(message.markdown, /预计|2026-12-15|@dd-support|@所有人/);
      assert.match(message.markdown, /派发管理员分配了此任务/);
      assert.equal(message.actions?.length, 1); assert.equal(message.actions[0]!.title, "查看任务");
      const url = new URL(message.actions[0]!.url); assert.equal(url.searchParams.get("task"), tasks[index]!.id); assert.equal(url.hash, "#tasks");
      assert.equal((await f.assignments.status(tasks[index]!.id)).current?.status, "sent");
    }
    await f.assignments.flush(); assert.equal(f.messages.length, 3);
    const task = tasks[0]!;
    await f.updateOwner(task.id, "owner");
    await f.tasks.updateCandidate(task.id, { plannedCompletionDate: "2026-12-20", title: "只修改标题" }, assignmentActor);
    await f.assignments.flush(); assert.equal(f.messages.length, 3);
    await f.updateOwner(task.id, "next"); await f.assignments.flush();
    assert.deepEqual(f.messages.at(-1)!.message.atUserIds, ["dd-next"]);
    assert.match(f.messages.at(-1)!.message.markdown, /由肖强调整为张三/);
  } finally { await f.delivery.close(); }
});

it("skips unassigned and opted-out tasks, preserves the assignment on failure, and retries the same frozen record", async () => {
  const f = await assignmentFixture();
  try {
    await f.create(f.appProject.id, "");
    const muted = await f.create(f.appProject.id, "owner", false);
    await f.assignments.flush(); assert.equal(f.messages.length, 0);
    assert.equal((await f.assignments.status(muted.id)).current?.status, "muted");
    f.setFailure(true);
    const task = await f.create(); await f.assignments.flush();
    assert.equal((await f.repository.findCandidate(task.id))!.assignees!.ownerId, "owner");
    const failed = (await f.assignments.status(task.id)).current!;
    assert.equal(failed.status, "failed"); assert(failed.canRetry);
    assert.doesNotMatch(JSON.stringify(failed), /private-upstream-error/);
    await assert.rejects(f.assignments.retry(task.id, failed.id, { roles: ["member"], personnelUserId: "dd-owner" }), /管理员/);
    f.setFailure(false);
    const result = await f.assignments.retry(task.id, failed.id, assignmentActor);
    assert.equal(result.current!.id, failed.id); assert.equal(result.current!.status, "sent"); assert.equal(result.history.length, 1);
    await assert.rejects(f.assignments.retry(task.id, failed.id, assignmentActor), /仅失败/);
    await f.updateOwner(task.id, ""); await f.assignments.flush(); assert.equal(f.messages.length, 1);
    assert.equal((await f.assignments.status(task.id)).current, undefined);
  } finally { await f.delivery.close(); }
});

it("recovers persisted assignments after restart and prevents obsolete queued messages from reaching any group", async () => {
  const f = await assignmentFixture();
  try {
    const task = await f.create();
    const queued: ReturnType<NotificationRuleEngine["evaluate"]> = [];
    const engine = new NotificationRuleEngine(assignmentNotificationRules());
    const producer = () => new AssignmentNotificationService(f.repository, f.notifications, async event => {
      const notifications = await f.notifications.saveTasks(engine.evaluate(event)); queued.push(...notifications);
      await f.notifications.recordQueueResults(notifications.map(item => ({ taskId: item.id, channel: item.channel, status: "queued", recordedAt: new Date().toISOString() })));
    }, true, id => f.delivery.retry(id));
    await producer().flush(); assert.equal((await f.assignments.status(task.id)).current!.status, "queued");
    const old = queued[0]!;
    await f.updateOwner(task.id, "next");
    assert.equal((await f.center.deliver(old)).status, "skipped"); assert.equal(f.messages.length, 0);
    await producer().flush(); assert.equal(queued.length, 2);
    await f.updateOwner(task.id, "");
    assert.equal((await f.center.deliver(queued[1]!)).status, "skipped");
    await f.updateOwner(task.id, "owner");
    await producer().flush();
    assert.equal((await f.center.deliver(old)).status, "skipped", "A → B → A must not revive A's old notification");
    assert.equal((await f.center.deliver(queued[2]!)).status, "sent");
    await producer().flush(); assert.equal(queued.length, 3);
    // Publication succeeded, but the producer crashed before marking the task's intent recorded.
    const saved = (await f.repository.findCandidate(task.id))!; saved.assignmentNotice!.state = "pending"; await f.repository.saveCandidate(saved);
    await producer().flush(); assert.equal(queued.length, 3);
    await f.repository.savePersonnel((await f.repository.listPersonnel()).map(person => ({ ...person, enabled: false })));
    assert.equal((await f.center.deliver(queued[2]!)).status, "skipped");
  } finally { await f.delivery.close(); }
});

it("keeps assignment notification configuration independent from the progress robot and validates the form choice", async () => {
  assert.throws(() => loadReleaseTestingConfig({ TASK_ASSIGNMENT_NOTIFICATION_ENABLED: "yes" }));
  assert.throws(() => loadReleaseTestingConfig({ TASK_ASSIGNMENT_NOTIFICATION_ENABLED: "true" }));
  assert.equal(loadReleaseTestingConfig({ TASK_ASSIGNMENT_NOTIFICATION_ENABLED: "true", TASK_NOTIFICATION_PUBLIC_URL: "https://relay.test/management" }).assignmentNotifications!.enabled, true);
  const parsed = await parseTaskCreate((async function* () { yield Buffer.from(JSON.stringify({ projectId: "a", title: "b", notifyOwner: false, assignees: assignmentPeople("owner") })); })(), { "content-type": "application/json" });
  assert.equal(parsed.fields.notifyOwner, "false");
});
