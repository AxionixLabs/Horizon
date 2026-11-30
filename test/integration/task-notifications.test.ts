import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import { TaskNotificationService } from "../../src/release-testing/notification-service.js";
import { renderTaskNotification } from "../../src/release-testing/notification-rules.js";
import { loadReleaseTestingConfig } from "../../src/release-testing/config.js";
import { normalizeAssignees } from "../../src/release-testing/task-assignees.js";
import { parseTaskCreate } from "../../src/release-testing/task-payload.js";
import { createRelayApplication } from "../../src/application.js";
import { createTaskNotificationModule } from "../../src/release-testing/notification-module.js";
import { createSecurityModule } from "../../src/security/module.js";
import { SecurityService } from "../../src/security/service.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { createRelayHttpServer } from "../../src/server.js";
import { newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import type { TaskNotificationInput } from "../../src/release-testing/notification-model.js";
import type { ProjectBusiness } from "../../src/release-testing/project-business.js";

const actor = { id: "admin", name: "管理员" };
const input = (revision: string): TaskNotificationInput => ({ requestId: randomUUID(), revision, personIds: ["owner"], platformIds: ["android"], note: "本轮已完成" });

it("routes confirmed previews to the project business group and freezes the destination across retries and duplicate requests", async () => {
  const f = await taskNotificationFixture();
  const routes: [ProjectBusiness, string, string][] = [["app", "AstraQA App", "dingtalk-astra-qa-app"], ["web", "AstraQA Web", "dingtalk-astra-qa-web"], ["productivity", "AstraQA", "dingtalk"]];
  try {
    let previous = await f.service.preview(f.task.id);
    let sentCount = 0;
    for (const [business, label, channel] of routes) {
      await f.repository.saveProject({ ...(await f.repository.listProjects())[0]!, business });
      const preview = await f.service.preview(f.task.id);
      assert.equal(preview.destination, label);
      assert.equal(preview.business, business);
      assert.equal(f.messages.length, sentCount, "opening a preview never sends");
      if (previous.business !== business) {
        await assert.rejects(f.service.send(f.task.id, input(previous.revision), actor), /已变化/);
      }
      const data = input(preview.revision);
      f.setFailure(true);
      const failed = await f.service.send(f.task.id, data, actor);
      assert.equal(failed.status, "failed");
      assert.equal(failed.destination, label);
      assert.equal((await f.notifications.findById(failed.id))!.task.channel, channel);
      f.setFailure(false);
      const sent = await f.service.retry(f.task.id, failed.id, id => f.delivery.retry(id));
      assert.equal(sent.status, "sent"); assert.equal(sent.destination, label);
      assert.equal(f.channels.at(-1), channel);
      assert.deepEqual(f.messages.at(-1)!.atUserIds, ["dd-owner"]);
      assert.equal((await f.service.send(f.task.id, data, actor)).id, sent.id);
      assert.equal(f.messages.length, ++sentCount);
      previous = preview;
    }
    assert.deepEqual((await f.service.history(f.task.id)).map(record => record.destination).sort(), routes.map(route => route[1]).sort());

    const data = input(previous.revision);
    f.setFailure(true);
    const failed = await f.service.send(f.task.id, data, actor);
    await f.repository.saveProject({ ...(await f.repository.listProjects())[0]!, business: "web" });
    f.setFailure(false);
    await assert.rejects(f.service.retry(f.task.id, failed.id, id => f.delivery.retry(id)), /已变化/);
    assert.equal((await f.service.send(f.task.id, data, actor)).id, failed.id, "same confirmed request stays bound to its original notification");
    assert.equal(f.messages.length, sentCount);
  } finally { await f.delivery.close(); }
});

it("keeps notification platforms in configured order despite task selection, reselection and delivery order", async () => {
  const f = await taskNotificationFixture();
  try {
    const targets = await f.repository.listTargets();
    await f.tasks.saveTargets([...targets, { id: "server", name: "Neewer Home", kind: "server", platform: "server", enabled: true }]);
    await f.tasks.updateCandidate(f.task.id, { linkedTargets: ["server", "android"] });
    const preview = await f.service.preview(f.task.id);
    assert.deepEqual(preview.platforms.map(platform => platform.id), ["android", "server"]);
    const receipt = await f.service.send(f.task.id, { ...input(preview.revision), platformIds: ["server", "android", "server"] }, actor);
    assert.deepEqual(receipt.content.platforms.map(platform => platform.id), ["android", "server"]);
    assert.match(f.messages[0]!.markdown, /Android[^\n]+\n\nServer[^\n]+/);
    assert.deepEqual((await f.service.history(f.task.id))[0]!.content.platforms.map(platform => platform.id), ["android", "server"]);

    await f.tasks.saveTargets((await f.repository.listTargets()).reverse());
    const reordered = await f.service.preview(f.task.id);
    assert.deepEqual(reordered.platforms.map(platform => platform.id), ["server", "android"]);
    await assert.rejects(f.service.send(f.task.id, { ...input(preview.revision), platformIds: ["android", "server"] }, actor), /已变化/);
    const next = await f.service.send(f.task.id, { ...input(reordered.revision), platformIds: ["android", "server"] }, actor);
    assert.deepEqual(next.content.platforms.map(platform => platform.id), ["server", "android"]);
    assert.match(f.messages[1]!.markdown, /Server[^\n]+\n\nAndroid[^\n]+/);
    assert.deepEqual((await f.service.history(f.task.id)).find(item => item.id === receipt.id)!.content.platforms.map(platform => platform.id), ["android", "server"]);
  } finally { await f.delivery.close(); }
});

it("previews real platform states and stable personnel identities without sending; guards stale and disabled recipients", async () => {
  const f = await taskNotificationFixture();
  const preview = await f.service.preview(f.task.id);
  assert.deepEqual(preview.selectedPersonIds, ["owner", "support", "related"]);
  assert.deepEqual(preview.selectedPlatformIds, ["android", "ios"]);
  assert.deepEqual(preview.people[0]!.roles, ["主责", "支撑"]);
  assert.deepEqual(preview.platforms.map(platform => platform.platform), ["android", "ios"]);
  assert.equal(preview.platforms[0]!.percent, 100); assert.equal(preview.platforms[1]!.percent, 80);
  assert.equal(f.messages.length, 0); assert.equal((await f.service.history(f.task.id)).length, 0);
  for (const patch of [{ personIds: ["disabled"] }, { platformIds: [] }, { platformIds: ["foreign"] }, { note: "a".repeat(1501) }, { requestId: "invalid" }, { revision: "invalid" }]) {
    await assert.rejects(f.service.send(f.task.id, { ...input(preview.revision), ...patch }, actor));
  }
  await f.tasks.updateCandidate(f.task.id, { targetId: "ios", progressStatus: "paused", blockers: ["插入需求"] });
  await assert.rejects(f.service.send(f.task.id, input(preview.revision), actor), /已变化/);
  const paused = await f.service.preview(f.task.id);
  assert.equal(paused.platforms[1]!.status, "已暂停");
  const pausedMessage = await f.service.send(f.task.id, { ...input(paused.revision), platformIds: ["ios"], note: "等待恢复" }, actor);
  assert.match(renderTaskNotification(pausedMessage.content).markdown, /iOS[^\n]+\n\n阻塞说明：插入需求\n\n等待恢复/);
  await f.tasks.updateCandidate(f.task.id, { owner: "同名" });
  assert.deepEqual((await f.service.preview(f.task.id)).selectedPersonIds, ["owner", "support", "related"], "saving the same name retains confirmed identities even with duplicate names");
  assert.equal(f.messages.length, 1);
});

it("defaults all assigned roles from unique full names while leaving ambiguous or unavailable identities unselected", async () => {
  const f = await taskNotificationFixture();
  try {
    const personnel = await f.repository.listPersonnel();
    await f.repository.savePersonnel([...personnel, { ...personnel[0]!, id: "unique-owner", name: "主责人员", userId: "dd-unique-owner" },
      { ...personnel[0]!, id: "unique-support", name: "支撑人员", userId: "dd-unique-support" },
      { ...personnel[0]!, id: "unlinked", name: "未关联", userId: "" }].reverse());
    const task = await f.tasks.createCandidate({ projectId: f.task.projectId, title: "已有任务默认通知名单", owner: "主责人员", testSupports: ["支撑人员", "主责人员"], developers: ["研发", "支撑人员"], linkedTargets: ["android"] });
    const preview = await f.service.preview(task.id);
    assert.deepEqual(preview.selectedPersonIds, ["unique-owner", "unique-support", "related"]);
    assert.deepEqual(preview.people.find(person => person.id === "unique-owner")!.roles, ["主责", "支撑"]);
    assert.deepEqual(preview.people.find(person => person.id === "unique-support")!.roles, ["支撑", "相关人员"]);
    assert.deepEqual(preview.unresolvedPeople, []);
    assert.equal(f.messages.length, 0);
    const sent = await f.service.send(task.id, { ...input(preview.revision), personIds: preview.selectedPersonIds }, actor);
    assert.equal(sent.status, "sent");
    assert.deepEqual(f.messages[0]!.atUserIds, ["dd-unique-owner", "dd-unique-support", "dd-related"]);

    await f.tasks.updateCandidate(task.id, { owner: "同名", testSupports: ["停用", "未关联", "不存在"], developers: ["研发"] });
    const unresolved = await f.service.preview(task.id);
    assert.deepEqual(unresolved.selectedPersonIds, ["related"]);
    assert.deepEqual(unresolved.unresolvedPeople, ["同名", "停用", "未关联", "不存在"]);
    await assert.rejects(f.service.send(task.id, { ...input(preview.revision), personIds: preview.selectedPersonIds }, actor), /已变化/);

    await f.repository.savePersonnel((await f.repository.listPersonnel()).filter(person => person.id !== "owner"));
    const missingId = await f.service.preview(f.task.id);
    assert.deepEqual(missingId.selectedPersonIds, ["support", "related"], "a missing saved ID must not bind to another person with the same name");
    assert.deepEqual(missingId.people.find(person => person.id === "support")!.roles, ["支撑"]);
    assert(missingId.unresolvedPeople.includes("未关联人员"));
  } finally { await f.delivery.close(); }
});

it("sends the edited snapshot with actual atUserIds, deduplicates repeated clicks and preserves receipts across service restarts", async () => {
  const f = await taskNotificationFixture(), preview = await f.service.preview(f.task.id);
  const data = { ...input(preview.revision), personIds: ["owner", "owner", "related"], platformIds: ["android", "ios"], note: "手动修改后的通知说明" };
  const results = await Promise.all([f.service.send(f.task.id, data, actor), f.service.send(f.task.id, data, actor)]);
  assert.equal(results[0]!.id, results[1]!.id); assert.equal(f.messages.length, 1);
  assert.equal(results[0]!.status, "sent"); assert.deepEqual(f.messages[0]!.atUserIds, ["dd-owner", "dd-related"]);
  assert.equal(f.messages[0]!.atAll, false); assert.match(f.messages[0]!.markdown, /@dd-owner/);
  assert.doesNotMatch(f.messages[0]!.markdown, /@dd-support|通知人员：|操作人：/); assert.match(f.messages[0]!.markdown, /手动修改后的通知说明/);
  assert.equal(results[0]!.content.sender, actor.name);
  assert.equal(f.messages[0]!.actions?.length, 1); assert.match(f.messages[0]!.actions![0]!.url, /task=/);
  assert.equal((await f.repository.findCandidate(f.task.id))!.testSupports.length, 2);
  const restarted = new TaskNotificationService(f.repository, f.notifications, async () => { throw Error("must not republish"); }, f.config, f.reports);
  assert.equal((await restarted.send(f.task.id, data, actor)).status, "sent");
  await assert.rejects(restarted.send(f.task.id, { ...data, note: "changed" }, actor), /已确认/);
  assert.equal((await restarted.history(f.task.id)).length, 1); assert.equal((await restarted.history("another-task")).length, 0);
  assert.deepEqual(renderTaskNotification({ ...results[0]!.content, recipients: [] }).atUserIds, []);
});

it("sends all-person and no-mention notifications, preserves the scope on retries and leaves task assignments unchanged", async () => {
  const f = await taskNotificationFixture(), preview = await f.service.preview(f.task.id);
  await assert.rejects(f.service.send(f.task.id, { ...input(preview.revision), atAll: true }, actor), /不能同时选择个人/);
  for (const atAll of [false, true]) {
    f.setFailure(true);
    const data = { ...input(preview.revision), personIds: [], atAll };
    const failed = await f.service.send(f.task.id, data, actor);
    assert.equal(failed.status, "failed"); assert.equal(failed.content.atAll, atAll);
    assert.deepEqual(failed.content.recipients, []);
    f.setFailure(false);
    const receipt = await f.service.retry(f.task.id, failed.id, id => f.delivery.retry(id));
    assert.equal(receipt.status, "sent");
    const message = f.messages.at(-1)!;
    assert.equal(message.atAll, atAll); assert.deepEqual(message.atUserIds, []);
    assert.equal(message.markdown.includes("@所有人"), atAll);
    assert.doesNotMatch(message.markdown, /@dd-|通知人员：|操作人：/);
    if (!atAll) { assert.doesNotMatch(message.markdown, /---\s*$/); }
    await assert.rejects(f.service.send(f.task.id, { ...data, atAll: !atAll }, actor), /已确认/);
    assert.equal((await f.service.send(f.task.id, data, actor)).status, "sent");
  }
  assert.equal(f.messages.length, 2);
  assert.equal((await f.service.history(f.task.id)).length, 2);
  assert.deepEqual((await f.service.preview(f.task.id)).selectedPersonIds, ["owner", "support", "related"]);
});

it("keeps failures inspectable without leaking upstream errors; retries frozen messages only while facts are current", async () => {
  const f = await taskNotificationFixture(); f.setFailure(true);
  const data = input((await f.service.preview(f.task.id)).revision);
  const result = await f.service.send(f.task.id, data, actor);
  assert.equal(result.status, "failed"); assert.doesNotMatch(JSON.stringify(result), /upstream-secret/);
  assert.equal((await f.service.send(f.task.id, data, actor)).status, "failed");
  await assert.rejects(f.service.retry("another-task", result.id, id => f.delivery.retry(id)), /不存在/);
  await assert.rejects(f.service.retry(f.task.id, result.id, async () => { throw Error("private"); }), /暂未完成重试/);
  f.setFailure(false);
  const retried = await f.service.retry(f.task.id, result.id, id => f.delivery.retry(id));
  assert.equal(retried.status, "sent"); assert.equal(f.messages.length, 1);
  await assert.rejects(f.service.retry(f.task.id, result.id, id => f.delivery.retry(id)), /只有失败/);
  f.setFailure(true);
  const failed = await f.service.send(f.task.id, { ...data, requestId: randomUUID() }, actor);
  await f.tasks.updateCandidate(f.task.id, { title: "任务已修改" });
  await assert.rejects(f.service.retry(f.task.id, failed.id, id => f.delivery.retry(id)), /已变化/);
  const unavailable = new TaskNotificationService(f.repository, f.notifications, async () => { throw Error("private"); }, f.config, f.reports);
  await assert.rejects(unavailable.send(f.task.id, input((await unavailable.preview(f.task.id)).revision), actor), /暂未入队/);
  const disabled = new TaskNotificationService(f.repository, f.notifications, async () => {}, { enabled: false }, f.reports);
  await assert.rejects(disabled.send(f.task.id, data, actor), /尚未启用/);
  await assert.rejects(disabled.retry(f.task.id, failed.id, async () => {}), /尚未启用/);
});

it("sends inline title and body edits without changing task facts or the identity-backed mention list", async () => {
  const f = await taskNotificationFixture(), preview = await f.service.preview(f.task.id);
  for (const draft of [{ title: " " }, { body: "" }, { title: "a".repeat(181) }, { body: "字".repeat(4001) }]) {
    await assert.rejects(f.service.send(f.task.id, { ...input(preview.revision), draft }, actor), /请填写|超出 1 个字符/);
  }
  const data = { ...input(preview.revision), draft: { title: "手动改写的标题", body: "第一段\n\n第二段 <img src=x> @dd-related\r\n第三行\n第四行\r第五行" } };
  const receipt = await f.service.send(f.task.id, data, actor);
  const rendered = f.messages[0]!;
  assert.match(rendered.markdown, /^### 手动改写的标题/);
  assert.match(rendered.markdown, /第一段\n\n第二段/);
  assert.match(rendered.markdown, /\n\n第三行\n\n第四行\n\n第五行\n\n---/);
  assert.doesNotMatch(rendered.markdown, /\r|[^\n]\n[^\n]/);
  assert(rendered.markdown.includes("\\<img src=x\\> \\@dd\\-related"));
  assert.deepEqual(rendered.atUserIds, ["dd-owner"]); assert.equal(rendered.atAll, false);
  assert.doesNotMatch(rendered.markdown, /通知人员：|操作人：/);
  assert.deepEqual(receipt.content.draft, data.draft);
  assert.equal((await f.repository.findCandidate(f.task.id))!.title, f.task.title);
  assert.equal((await f.service.history(f.task.id))[0]!.content.draft!.body, data.draft.body);
  await assert.rejects(f.service.send(f.task.id, { ...data, draft: { ...data.draft, body: "changed" } }, actor), /已确认/);
  assert.equal(f.messages.length, 1);
});

it("preserves text at the exact limits and rejects oversized edited or generated content before publishing", async () => {
  const f = await taskNotificationFixture();
  const draft = { title: "😀".repeat(90), body: "😀".repeat(1999) + "完成" };
  const receipt = await f.service.send(f.task.id, { ...input((await f.service.preview(f.task.id)).revision), draft }, actor);
  assert.deepEqual(receipt.content.draft, draft);
  assert(f.messages[0]!.markdown.includes(draft.body));
  const data = input((await f.service.preview(f.task.id)).revision);
  await assert.rejects(f.service.send(f.task.id, { ...data, draft: { body: draft.body + "😀" } }, actor), /正文超出 2 个字符/);
  await assert.rejects(f.service.send(f.task.id, { ...data, draft: { title: draft.title + "字" } }, actor), /标题超出 1 个字符/);
  await f.tasks.updateCandidate(f.task.id, { title: "字".repeat(181) });
  await assert.rejects(f.service.send(f.task.id, input((await f.service.preview(f.task.id)).revision), actor), /标题超出 1 个字符/);
  await f.tasks.updateCandidate(f.task.id, { title: "正常任务标题", targetId: "android", progressStatus: "blocked", blockers: ["字".repeat(4000)] });
  const updated = input((await f.service.preview(f.task.id)).revision);
  await assert.rejects(f.service.send(f.task.id, updated, actor), /正文超出/);
  assert.equal(f.messages.length, 1);
  const edited = await f.service.send(f.task.id, { ...updated, draft: { body: "已人工精简的阻塞说明" } }, actor);
  assert.equal(edited.status, "sent");
  assert.equal(f.messages.length, 2);
});

it("validates notification configuration and explicit personnel associations", async () => {
  assert.deepEqual(loadReleaseTestingConfig({}), {});
  for (const env of [{ TASK_NOTIFICATION_ENABLED: "yes" }, { TASK_NOTIFICATION_ENABLED: "true" }, { TASK_NOTIFICATION_PUBLIC_URL: "file:///tmp/a" }, { TASK_NOTIFICATION_PUBLIC_URL: "https://user:pass@example.com" }]) assert.throws(() => loadReleaseTestingConfig(env));
  assert.equal(loadReleaseTestingConfig({ TASK_NOTIFICATION_ENABLED: "true", TASK_NOTIFICATION_PUBLIC_URL: "https://relay.test/management", ASTRA_QA_APP_ACCESS_TOKEN: "fake", ASTRA_QA_APP_SECRET: "fake" }).notifications?.enabled, true);
  const f = await taskNotificationFixture(), personnel = await f.repository.listPersonnel();
  const normalized = normalizeAssignees(JSON.stringify({ ownerId: "support", supportIds: [], relatedIds: ["related", "related"] }), personnel);
  assert.equal(normalized.assignees.ownerId, "support"); assert.equal(normalized.developers.length, 1);
  const parsed = await parseTaskCreate((async function* () { yield Buffer.from(JSON.stringify({ assignees: normalized.assignees })); })(), { "content-type": "application/json" });
  const created = await f.tasks.createCandidate({ projectId: f.task.projectId, title: "JSON 人员关联", owner: "同名", assignees: parsed.fields.assignees });
  assert.deepEqual(created.assignees, normalized.assignees);
  assert.deepEqual((await f.service.preview(created.id)).selectedPersonIds, ["support", "related"]);
  for (const value of [null, "{", [], {}, { ownerId: "owner", supportIds: null, relatedIds: [] }, { ownerId: "disabled", supportIds: [], relatedIds: [] }]) assert.throws(() => normalizeAssignees(value, personnel));
  await assert.rejects(f.service.preview("missing"), /任务不存在/);
});

it("allows authenticated preview and history but reserves sending and retry for task operators", async () => {
  const f = await taskNotificationFixture();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const app = createRelayApplication([createSecurityModule(security), createTaskNotificationModule(f.repository, f.notifications, f.config, f.reports)]).setAuthenticator(security);
  const remove = app.events.subscribe("task_notification", event => f.delivery.handle(event).then(() => undefined));
  await app.initialize();
  await security.repository.saveUser(newAuthUser({ username: "member", displayName: "member", passwordHash: hashPassword("test-password-123"), roles: ["member"], active: true }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`, path = `${base}/api/v1/management/tasks/${f.task.id}/notifications`;
  const login = async (username: string) => { const response = await fetch(base + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password: "test-password-123" }) }); return response.headers.get("set-cookie")!.split(";")[0]!; };
  try {
    assert.equal((await fetch(path + "/preview")).status, 401);
    const member = await login("member"), admin = await login("root");
    const readonlyPreview = await fetch(path + "/preview", { headers: { cookie: member } });
    assert.equal(readonlyPreview.status, 200);
    assert.equal((await readonlyPreview.json() as { canSend: boolean }).canSend, false);
    assert.equal((await fetch(path + "/history", { headers: { cookie: member } })).status, 200);
    for (const action of ["send", "retry"]) assert.equal((await fetch(path + "/" + action, { method: "POST", headers: { cookie: member, "content-type": "application/json" }, body: "{}" })).status, 403);
    const headers = { cookie: admin, "content-type": "application/json" };
    const preview = await fetch(path + "/preview", { headers }).then(r => r.json()) as { revision: string };
    for (const body of ["{", "null", JSON.stringify({}), JSON.stringify({ ...input(preview.revision), personIds: [1] })]) assert.equal((await fetch(path + "/send", { method: "POST", headers, body })).status, 400);
    for (const draft of [null, [], { body: "" }, { title: 12 }, { atUserIds: ["other"] }]) assert.equal((await fetch(path + "/send", { method: "POST", headers, body: JSON.stringify({ ...input(preview.revision), draft }) })).status, 400);
    for (const atAll of ["true", "false", 1, null, true]) assert.equal((await fetch(path + "/send", { method: "POST", headers, body: JSON.stringify({ ...input(preview.revision), atAll }) })).status, 400);
    const response = await fetch(path + "/send", { method: "POST", headers, body: JSON.stringify(input(preview.revision)) });
    assert.equal(response.status, 200); assert.equal((await response.json() as { status: string }).status, "sent");
    assert.equal((await fetch(path + "/history", { headers }).then(r => r.json()) as unknown[]).length, 1);
    for (const atAll of [false, true]) {
      const result = await fetch(path + "/send", { method: "POST", headers, body: JSON.stringify({ ...input(preview.revision), personIds: [], atAll }) });
      assert.equal(result.status, 200);
      assert.equal(f.messages.at(-1)!.atAll, atAll); assert.deepEqual(f.messages.at(-1)!.atUserIds, []);
    }
    assert.equal((await fetch(path + "/retry", { method: "POST", headers, body: JSON.stringify({ id: "missing" }) })).status, 404);
  } finally { remove(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); await f.delivery.close(); }
});
