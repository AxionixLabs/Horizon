import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const application = createRelayApplication([createReleaseTestingModule(new InMemoryReleaseTestingRepository())]);
  await application.initialize();
  const server = createRelayHttpServer({ releaseId: "test", access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" } }, application);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await application.dispose(); await new Promise<void>(resolve => server.close(() => resolve())); }
}

describe("test management task API", () => {
  it("creates a task with multi-person fields and stores a multipart submission sheet", async () => {
    await withServer(async base => {
      const projectResponse = await fetch(`${base}/api/v1/management/projects`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Neewer Home", owner: "owner" }),
      });
      assert.equal(projectResponse.status, 201);
      const project = await projectResponse.json() as { id: string };
      const form = new FormData();
      form.set("projectId", project.id);
      form.set("title", "NF07 提测");
      form.set("owner", "徐烈");
      form.set("testSupports", JSON.stringify(["杨阳", "蒋芊"]));
      form.set("developers", JSON.stringify(["研发甲", "研发乙"]));
      form.set("priority", "P0");
      form.set("plannedSubmitDate", "2026-11-20");
      form.set("plannedCompletionDate", "2026-11-25");
      form.set("actualCompletionDate", "2026-11-24");
      form.set("linkedTargets", "[]");
      form.set("linkedDevices", JSON.stringify(["NF07"]));
      form.set("attachment", new Blob([Buffer.from("submission-sheet")], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "NF07-提测单.docx");
      const createdResponse = await fetch(`${base}/api/v1/management/tasks`, { method: "POST", body: form });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json() as { id: string; priority: string; testSupports: string[]; developers: string[]; submissionAttachmentId: string };
      assert.equal(created.priority, "P0");
      assert.deepEqual(created.testSupports, ["杨阳", "蒋芊"]);
      assert.deepEqual(created.developers, ["研发甲", "研发乙"]);
      assert.ok(created.submissionAttachmentId);

      const boardResponse = await fetch(`${base}/api/v1/management/board`);
      const board = await boardResponse.json() as { attachments: Array<{ id: string; fileName: string; size: number }> };
      assert.deepEqual(board.attachments.map(value => ({ fileName: value.fileName, size: value.size })), [{ fileName: "NF07-提测单.docx", size: 16 }]);
      const download = await fetch(`${base}/api/v1/management/task-attachments/${created.submissionAttachmentId}`);
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from("submission-sheet"));

      const invalid = await fetch(`${base}/api/v1/management/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: project.id, title: "invalid", owner: "tester", plannedSubmitDate: "2026-02-31" }) });
      assert.equal(invalid.status, 400);
    });
  });
});
