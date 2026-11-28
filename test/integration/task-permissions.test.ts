import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { createTaskNotificationModule } from "../../src/release-testing/notification-module.js";
import { TaskAccessDeniedError } from "../../src/release-testing/task-permissions.js";
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";
import type { TaskNotificationPreview } from "../../src/release-testing/notification-model.js";
import type { TestReport } from "../../src/test-reports/types.js";
import { taskNotificationFixture } from "../helpers/task-notification-fixture.js";
import { seedTaskStage } from "../helpers/release-testing-fixture.js";

async function fixture() {
  const f = await taskNotificationFixture();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }), undefined, () => f.repository.listPersonnel());
  const app = createRelayApplication([createSecurityModule(security), createReleaseTestingModule(f.repository),
    createTaskNotificationModule(f.repository, f.notifications, f.config, f.reports),
    createTestReportsModule({ releaseRepository: f.repository, zentao: { baseUrl: "https://zentao.test", bugs: async () => [] } }),
  ]).setAuthenticator(security);
  const remove = app.events.subscribe("task_notification", event => f.delivery.handle(event).then(() => undefined));
  await app.initialize();
  for (const id of ["owner", "support", "related", "disabled", "unbound", "admin"]) await security.repository.saveUser(newAuthUser({
    username: id, displayName: "同名", roles: id === "admin" ? ["admin"] : ["member"], active: true,
    passwordHash: hashPassword("test-password-123"), ...(id === "unbound" || id === "admin" ? {} : { personnelUserId: `dd-${id}` }),
  }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const cookies: Record<string, string> = {};
  for (const username of ["root", "admin", "owner", "support", "related", "disabled", "unbound"]) {
    const response = await fetch(base + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password: "test-password-123" }) });
    assert.equal(response.status, 200); cookies[username] = response.headers.get("set-cookie")!.split(";")[0]!;
  }
  const call = (actor: string, path: string, method = "GET", body?: unknown) => fetch(base + path, {
    method, headers: { cookie: cookies[actor]!, ...(body instanceof FormData ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  const path = `/api/v1/management/tasks/${f.task.id}`;
  const advance = async (actor: string, targetId = "android") => call(actor, path + "/advance", "POST", { targetId, expectedUpdatedAt: (await f.repository.findCandidate(f.task.id))!.updatedAt });
  const upload = (actor: string) => { const form = new FormData(); form.append("attachment", new Blob(["proof"], { type: "text/plain" }), "proof.txt"); form.append("category", "testing"); form.append("targetId", "android"); return call(actor, path + "/attachment", "POST", form); };
  return { ...f, security, call, path, advance, upload, async close() { remove(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); await f.delivery.close(); } };
}

it("enforces ownership across content, attachment, progress, reports and notifications without matching names", async () => {
  const f = await fixture();
  try {
    const member = (await f.security.repository.listUsers()).find(user => user.username === "support")!;
    const now = new Date().toISOString();
    await f.security.repository.saveGroup({ id: "delegated", name: "delegated", description: "", memberIds: [member.id], permissions: ["task:content:write", "task:status:write", "task:progress:write", "task:assignees:write", "task:evidence:upload", "report:generate", "notification:manage"], createdAt: now, updatedAt: now });
    const before = await f.repository.findCandidate(f.task.id);
    for (const actor of ["support", "related", "unbound", "disabled"]) {
      const preview = await f.call(actor, f.path + "/notifications/preview");
      assert.equal(preview.status, 200); assert.equal((await preview.json() as TaskNotificationPreview).canSend, false);
      assert.equal((await f.call(actor, f.path + "/notifications/history")).status, 200);
      for (const body of [{ targetId: "android", progressPercent: 50 }, { requirement: { source: "text", summary: "forbidden" } }, { assignees: { ownerId: actor, supportIds: [], relatedIds: [] } }]) {
        assert.equal((await f.call(actor, f.path, "PATCH", body)).status, 403, actor);
      }
      assert.equal((await f.advance(actor)).status, 403, actor);
      assert.equal((await f.upload(actor)).status, 403, actor);
      assert.equal((await f.call(actor, "/api/v1/test-reports", "POST", { candidateId: f.task.id, targetIds: ["android"] })).status, 403);
      for (const action of ["send", "retry"]) assert.equal((await f.call(actor, f.path + "/notifications/" + action, "POST", {})).status, 403);
    }
    assert.deepEqual(await f.repository.findCandidate(f.task.id), before);
    assert.equal((await f.repository.listAttachments()).length, 0); assert.equal(f.messages.length, 0);
    const identity = await f.call("owner", "/api/v1/auth/me").then(r => r.json()) as { user: { personnelUserId: string } };
    assert.equal(identity.user.personnelUserId, "dd-owner");
    for (const body of [{ linkedTargets: ["android"] }, { owner: "伪装主责" }, { testSupports: [] }, { developers: [] }, { assignees: { ownerId: "support", supportIds: [], relatedIds: [] } }]) {
      assert.equal((await f.call("owner", f.path, "PATCH", body)).status, 403);
    }
    assert.equal((await f.call("owner", f.path, "PATCH", { requirement: { source: "text", summary: "主责维护需求" }, testing: { android: { content: "测试方案" } } })).status, 200);
    assert.equal((await f.upload("owner")).status, 201);
    const preview = await f.call("owner", f.path + "/notifications/preview").then(r => r.json()) as TaskNotificationPreview;
    assert.equal(preview.canSend, true);
    assert.equal((await f.call("owner", f.path + "/notifications/send", "POST", { requestId: randomUUID(), revision: preview.revision, note: "确认进度", personIds: [], platformIds: ["android"] })).status, 200);
    assert.equal(f.messages.length, 1);
    assert.equal((await f.call("owner", f.path, "DELETE")).status, 403);
    assert.equal((await f.call("owner", f.path + "/stage-correction", "POST", {})).status, 403);
  } finally { await f.close(); }
});

it("lets ordinary owners advance from test-ready through internal completion and generate, but never confirm submission, sign or launch", async () => {
  const f = await fixture();
  try {
    await seedTaskStage(f.repository, f.task.id, "to-submit");
    assert.equal((await f.advance("owner")).status, 403);
    assert.equal((await f.advance("admin")).status, 200);
    assert.equal((await f.advance("owner")).status, 200);
    for (const stage of ["test-running", "pre-release-running", "install-running"]) {
      assert.equal((await f.repository.findCandidate(f.task.id))!.targetProgress!.android!.currentProgress, stage);
      assert.equal((await f.advance("owner")).status, 400, "unfinished stages cannot advance");
      assert.equal((await f.call("owner", f.path, "PATCH", { targetId: "android", progressPercent: 100 })).status, 200);
      const response = await f.advance("owner"); assert.equal(response.status, 200, await response.text());
    }
    const ready = (await f.repository.findCandidate(f.task.id))!;
    assert.equal(ready.targetProgress!.android!.releaseState, "report-preparation");
    assert.equal(ready.targetProgress!.ios!.currentProgress, "to-submit", "each platform keeps its own stage");
    const generated = await f.call("owner", "/api/v1/test-reports", "POST", { candidateId: f.task.id, targetIds: ["android"] });
    assert.equal(generated.status, 201);
    const report = await generated.json() as TestReport;
    for (const actor of ["owner", "support"]) assert.equal((await f.call(actor, `/api/v1/test-reports/${report.id}/sign`, "POST", { expectedReviewRevision: report.reviewRevision ?? 0 })).status, 403);
    const submitted = await f.call("owner", `/api/v1/test-reports/${report.id}/submit`, "POST", { expectedRevision: report.reviewRevision ?? 0 });
    assert.equal(submitted.status, 200);
    const signed = await f.call("admin", `/api/v1/test-reports/${report.id}/sign`, "POST", { expectedReviewRevision: 1 });
    assert.equal(signed.status, 200, await signed.text());
    assert.equal((await f.advance("owner")).status, 403);
    assert.equal((await f.advance("admin")).status, 200);
    assert.equal((await f.repository.findCandidate(f.task.id))!.targetProgress!.android!.releaseState, "launched");
  } finally { await f.close(); }
});

it("allows only administrators to change all three personnel fields and transfers authority on the existing sessions", async () => {
  const f = await fixture();
  try {
    const before = (await f.repository.findCandidate(f.task.id))!;
    for (const ownerId of ["", "missing", "disabled"]) {
      assert.equal((await f.call("admin", f.path, "PATCH", { assignees: { ownerId, supportIds: [], relatedIds: [] } })).status, 400);
    }
    assert.deepEqual(await f.repository.findCandidate(f.task.id), before);
    const changed = await f.call("admin", f.path, "PATCH", { expectedUpdatedAt: before.updatedAt, assignees: { ownerId: "support", supportIds: ["related"], relatedIds: ["owner"] } });
    assert.equal(changed.status, 200);
    const task = await changed.json() as ReleaseCandidate;
    assert.deepEqual(task.assignees, { ownerId: "support", supportIds: ["related"], relatedIds: ["owner"] });
    assert.equal(task.owner, "同名"); assert.deepEqual(task.testSupports, ["研发"]); assert.deepEqual(task.developers, ["同名"]);
    assert.equal((await f.call("owner", f.path, "PATCH", { targetId: "android", progressPercent: 25 })).status, 403);
    assert.equal((await f.call("support", f.path, "PATCH", { targetId: "android", progressPercent: 25 })).status, 200);
    for (const [actor, expected] of [["owner", false], ["support", true]] as const) {
      const preview = await f.call(actor, f.path + "/notifications/preview").then(r => r.json()) as TaskNotificationPreview;
      assert.equal(preview.canSend, expected);
    }
    assert.equal((await f.call("owner", f.path + "/notifications/send", "POST", {})).status, 403);
    assert.equal((await f.call("admin", f.path, "PATCH", { expectedUpdatedAt: before.updatedAt, assignees: before.assignees })).status, 400, "stale dialogs cannot overwrite a reassignment");
    assert.equal((await f.call("root", f.path, "PATCH", { assignees: { ownerId: "owner", supportIds: [], relatedIds: [] } })).status, 200);
    const people = await f.repository.listPersonnel();
    await f.repository.savePersonnel(people.map(person => person.id === "owner" ? { ...person, enabled: false } : person));
    assert.equal((await f.call("owner", f.path, "PATCH", { title: "disabled owner" })).status, 403);
  } finally { await f.close(); }
});

it("checks ownership after acquiring the task lock so queued old-owner writes cannot cross a reassignment", async () => {
  const f = await taskNotificationFixture();
  try {
    let signalEntered!: () => void, signalRelease!: () => void;
    const entered = new Promise<void>(resolve => { signalEntered = resolve; });
    const release = new Promise<void>(resolve => { signalRelease = resolve; });
    const changeOwner = f.repository.withCandidateLock(f.task.id, async repository => {
      signalEntered(); await release;
      const task = (await repository.findCandidate(f.task.id))!;
      task.assignees!.ownerId = "support"; await repository.saveCandidate(task);
    });
    await entered;
    const write = f.tasks.updateCandidate(f.task.id, { title: "stale write" }, { roles: ["member"], personnelUserId: "dd-owner" });
    const denied = assert.rejects(write, TaskAccessDeniedError);
    signalRelease(); await changeOwner; await denied;
    assert.notEqual((await f.repository.findCandidate(f.task.id))!.title, "stale write");
  } finally { await f.delivery.close(); }
});
