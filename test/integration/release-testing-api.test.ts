import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createReleaseTestingModule, type ReleaseTestingModuleOptions } from "../../src/release-testing/module.js";
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";

async function withServer(run: (base: string) => Promise<void>, options: ReleaseTestingModuleOptions = {}): Promise<void> {
  const application = createRelayApplication([createReleaseTestingModule(new InMemoryReleaseTestingRepository(), options)]);
  await application.initialize();
  const server = createRelayHttpServer({ releaseId: "test", access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" } }, application);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await application.dispose(); await new Promise<void>(resolve => server.close(() => resolve())); }
}

describe("test management task API", () => {
  it("serves the official terminal compatibility matrix and persists enablement", async () => {
    await withServer(async base => {
      const initial = await fetch(`${base}/api/v1/management/compatibility-matrix`).then(response => response.json()) as Array<{ id: string; category: string; versions: Array<{ label: string }> }>;
      assert.deepEqual(initial.map(system => system.id), ["ios", "ipados", "android", "android-tablet", "harmonyos", "macos", "windows"]);
      assert.deepEqual(initial.find(system => system.id === "ios")?.versions.map(version => version.label), ["15", "16", "17", "18", "26", "27"]);
      assert.equal(initial.some(system => system.category === "tablet"), true);
      const response = await fetch(`${base}/api/v1/management/compatibility-matrix`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ systemId: "ios", versionId: "ios-17", enabled: false }) });
      assert.equal(response.status, 200);
      const saved = await response.json() as Array<{ id: string; versions: Array<{ id: string; enabled: boolean }> }>;
      assert.equal(saved.find(system => system.id === "ios")?.versions.find(version => version.id === "ios-17")?.enabled, false);
      const board = await fetch(`${base}/api/v1/management/board`).then(result => result.json()) as { compatibilityMatrix: Array<{ id: string }> };
      assert.deepEqual(board.compatibilityMatrix.map(system => system.id), ["ios", "ipados", "android", "android-tablet", "harmonyos", "macos", "windows"]);
    });
  });

  it("looks up normalized contacts without creating personnel", async () => {
    await withServer(async base => {
      for (const name of ["周宁", "林泽", "不存在"]) {
        const response = await fetch(`${base}/api/v1/management/personnel/lookup?name=${encodeURIComponent(name)}`);
        assert.equal(response.status, 200);
        const contacts = await response.json() as Array<{ userId: string }>;
        assert.deepEqual(contacts.map(contact => contact.userId), name === "周宁" ? ["zhou-ning"] : name === "林泽" ? ["lin-a", "lin-b"] : []);
        assert.deepEqual(await fetch(`${base}/api/v1/management/personnel`).then(result => result.json()), []);
      }
      assert.equal((await fetch(`${base}/api/v1/management/personnel/lookup?name=`)).status, 400);
      const unavailable = await fetch(`${base}/api/v1/management/personnel/lookup?name=${encodeURIComponent("异常")}`);
      assert.equal(unavailable.status, 400);
      assert.deepEqual(await unavailable.json(), { error: "钉钉联系人查询失败，暂时无法新增人员" });
    }, { resolveDingTalkUsers: async name => {
      if (name === "异常") throw new Error("private upstream failure");
      return name === "周宁" ? [{ userId: " zhou-ning ", name }, { userId: "zhou-ning" }, { userId: "bad\nid" }]
        : name === "林泽" ? [{ userId: "lin-a", name }, { userId: "lin-b", name }] : [];
    } });
  });

  it("requires a unique DingTalk user ID before adding personnel", async () => {
    await withServer(async base => {
      const missing = await fetch(`${base}/api/v1/management/personnel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "不存在", role: "tester" }) });
      assert.equal(missing.status, 400);
      const createdResponse = await fetch(`${base}/api/v1/management/personnel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "张三", role: "tester" }) });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json() as { name: string; role: string; userId: string };
      assert.equal(created.name, "张三");
      assert.equal(created.role, "tester");
      assert.equal(created.userId, "ding-zhang-san");
      const board = await fetch(`${base}/api/v1/management/board`).then(response => response.json()) as { personnel?: Array<{ userId: string }> };
      assert.deepEqual(board.personnel?.map(person => person.userId), ["ding-zhang-san"]);
    }, { resolveDingTalkUserIds: async name => name === "张三" ? ["ding-zhang-san"] : [] });
  });

  it("returns JSON after deleting personnel and removes them from refreshed lists", async () => {
    await withServer(async base => {
      const personnel: Array<{ id: string; userId: string }> = [];
      for (const [name, role] of [["张三", "tester"], ["李四", "developer"]]) {
        const response = await fetch(`${base}/api/v1/management/personnel`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, role }),
        });
        assert.equal(response.status, 201);
        personnel.push(await response.json() as { id: string; userId: string });
      }
      for (const person of [...personnel]) {
        const path = `${base}/api/v1/management/personnel/${encodeURIComponent(person.id)}`;
        const deleted = await fetch(path, { method: "DELETE" });
        assert.equal(deleted.status, 200);
        assert.deepEqual(await deleted.json(), { ok: true });
        personnel.shift();
        const board = await fetch(`${base}/api/v1/management/board`).then(response => response.json()) as { personnel: Array<{ id: string }> };
        assert.deepEqual(board.personnel.map(value => value.id), personnel.map(value => value.id));
        const repeated = await fetch(path, { method: "DELETE" });
        assert.equal(repeated.status, 400);
        assert.equal((await repeated.json()).error, "人员不存在");
      }
    }, { resolveDingTalkUserIds: async name => [`ding-${name}`] });
  });

  it("returns labeled candidates when a DingTalk name is ambiguous", async () => {
    await withServer(async base => {
      const ambiguous = await fetch(`${base}/api/v1/management/personnel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "林泽", role: "tester" }) });
      assert.equal(ambiguous.status, 409);
      const body = await ambiguous.json() as { error: string; candidates: Array<{ userId: string; department?: string; position?: string }> };
      assert.match(body.error, /候选列表/);
      assert.deepEqual(body.candidates, [
        { userId: "lin-z-a", name: "林泽", department: "质量中心", position: "测试工程师" },
        { userId: "lin-z-b", name: "林泽", department: "研发中心", position: "后端工程师" },
      ]);
      const selected = await fetch(`${base}/api/v1/management/personnel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "林泽", role: "tester", userId: "lin-z-b" }) });
      assert.equal(selected.status, 201);
      assert.equal((await selected.json()).userId, "lin-z-b");
    }, { resolveDingTalkUsers: async name => name === "林泽" ? [
      { userId: "lin-z-a", name: "林泽", department: "质量中心", position: "测试工程师" },
      { userId: "lin-z-b", name: "林泽", department: "研发中心", position: "后端工程师" },
    ] : [] });
  });

  it("creates a task with multi-person fields and uploads the submission sheet from task detail", async () => {
    await withServer(async base => {
      const projectResponse = await fetch(`${base}/api/v1/management/projects`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Neewer Home", owner: "owner", logoDataUrl: "data:image/png;base64,AA==" }),
      });
      assert.equal(projectResponse.status, 201);
      const project = await projectResponse.json() as { id: string; logoDataUrl?: string };
      assert.equal(project.logoDataUrl, "data:image/png;base64,AA==");
      const replacementLogo = "data:image/webp;base64,AA==";
      const replacedProjectResponse = await fetch(`${base}/api/v1/management/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ logoDataUrl: replacementLogo }),
      });
      assert.equal(replacedProjectResponse.status, 200);
      assert.equal((await replacedProjectResponse.json()).logoDataUrl, replacementLogo);
      const clearedProjectResponse = await fetch(`${base}/api/v1/management/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ logoDataUrl: null }),
      });
      assert.equal(clearedProjectResponse.status, 200);
      assert.equal((await clearedProjectResponse.json()).logoDataUrl, PROJECT_LOGO_CONFIG.generic);
      const form = new FormData();
      form.set("projectId", project.id);
      form.set("title", "NF07 提测");
      form.set("owner", "徐烈");
      form.set("taskType", "线上问题");
      form.set("testSupports", JSON.stringify(["杨阳", "蒋芊"]));
      form.set("developers", JSON.stringify(["研发甲", "研发乙"]));
      form.set("priority", "P0");
      form.set("plannedSubmitDate", "2026-11-20");
      form.set("plannedCompletionDate", "2026-11-25");
      form.set("actualCompletionDate", "2026-11-24");
      form.set("linkedTargets", "[]");
      const createdResponse = await fetch(`${base}/api/v1/management/tasks`, { method: "POST", body: form });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json() as { id: string; taskType: string; priority: string; testSupports: string[]; developers: string[] };
      assert.equal(created.taskType, "线上问题");
      assert.equal(created.priority, "P0");
      assert.deepEqual(created.testSupports, ["杨阳", "蒋芊"]);
      assert.deepEqual(created.developers, ["研发甲", "研发乙"]);
      const attachmentForm = new FormData();
      attachmentForm.set("attachment", new Blob([Buffer.from("submission-sheet")], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "NF07-提测单.docx");
      const attachmentResponse = await fetch(`${base}/api/v1/management/tasks/${created.id}/attachment`, { method: "POST", body: attachmentForm });
      assert.equal(attachmentResponse.status, 201);
      const attached = await attachmentResponse.json() as { submissionAttachmentId: string };
      assert.ok(attached.submissionAttachmentId);

      const testingUpdate = await fetch(`${base}/api/v1/management/tasks/${created.id}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ progress: "to-submit", testing: { ios: { compatibilityVersionIds: ["ios-17", "ios-17"] }, android: { compatibilityVersionIds: ["android-16"] } } }),
      });
      assert.equal(testingUpdate.status, 200);
      const updatedTask = await testingUpdate.json() as { testing?: Record<string, { compatibilityVersionIds?: string[] }> };
      assert.deepEqual(updatedTask.testing?.ios?.compatibilityVersionIds, ["ios-17"]);
      assert.deepEqual(updatedTask.testing?.android?.compatibilityVersionIds, ["android-16"]);

      const boardResponse = await fetch(`${base}/api/v1/management/board`);
      const board = await boardResponse.json() as { attachments: Array<{ id: string; fileName: string; size: number }> };
      assert.deepEqual(board.attachments.map(value => ({ fileName: value.fileName, size: value.size })), [{ fileName: "NF07-提测单.docx", size: 16 }]);
      const download = await fetch(`${base}/api/v1/management/task-attachments/${attached.submissionAttachmentId}`);
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from("submission-sheet"));

      const invalid = await fetch(`${base}/api/v1/management/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: project.id, title: "invalid", owner: "tester", plannedSubmitDate: "2026-02-31" }) });
      assert.equal(invalid.status, 400);
    });
  });
});
