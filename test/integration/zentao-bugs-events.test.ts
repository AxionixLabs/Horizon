import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { AiTextResult } from "../../src/ai/types.js";
import type { Config } from "../../src/config.js";
import type { RelayModule } from "../../src/core/module.js";
import { createRelayServer } from "../../src/server.js";
import { createZentaoBugsEventsModule } from "../../src/zentao-bugs-events/module.js";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import type { ZentaoBugsClient } from "../../src/zentao-bugs-events/types.js";

const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "token", dingTalkSecret: "secret", timeoutMs: 1000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://127.0.0.1:6379",
    attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://relayhub:relayhub@127.0.0.1/relayhub" },
};

const aiResult: AiTextResult = {
  id: "analysis-1", model: "test", apiStyle: "responses",
  text: JSON.stringify({
    title: "【待确认】连接失败", summary: "应用连接失败", steps: ["点击连接"], actualResult: "连接失败",
    expectedResult: "连接成功", suspectedCause: "连接异常", confidence: 0.95, evidenceLineNumbers: [1],
    applicationProbability: 0.95, applicationAttributionReason: "目标应用直接抛出异常",
    attributionEvidenceLineNumbers: [1], competingCauses: [], warnings: [],
  }),
};

const aiModule: RelayModule = {
  name: "test-ai",
  register({ capabilities }) {
    return capabilities.register({ name: "ai.text.generate", access: "action", description: "Test AI",
      inputSchema: { type: "object" }, async execute() { return aiResult; } });
  },
};

const client: ZentaoBugsClient = {
  bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
  async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
  async resolveProduct() { return { id: 1, name: "Product" }; },
  async resolveAssignee() { return undefined; },
  async createBug() { return { created: true, bugId: 42 }; },
  async createBugWithFiles(_input, attachments) {
    return { created: true, bugId: 42,
      attachments: attachments.map((attachment, index) => ({ attached: true, fileName: attachment.fileName,
        fileId: 100 + index })) };
  },
  async attachFiles(_bugId, attachments) {
    return attachments.map(attachment => ({ attached: true, fileName: attachment.fileName }));
  },
};

describe("ZenTao BUG intake on the main API", () => {
  it("accepts categorized multipart attachments on port 8000 and exposes the result for polling", async () => {
    const app = createRelayApplication([aiModule, createZentaoBugsEventsModule(
      { url: "https://zentao.example/api.php/v2/bugs" }, client, new InMemoryLogSubmissionRepository())]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const form = new FormData();
      form.append("submissionId", "main-api-multipart");
      form.append("submissionSource", "manual_review");
      form.append("token", "request-zentao-token");
      form.append("productID", "1");
      form.append("files[]", new Blob(["11-03 10:00:00 E App: FATAL EXCEPTION"], { type: "text/plain" }), "phone.log");
      form.append("categories[]", "log");
      form.append("files[]", new Blob(["image-bytes"], { type: "image/png" }), "screen.png");
      form.append("categories[]", "screenshot");
      const accepted = await fetch(base + "/api/v1/zentao-bugs-events/submissions", { method: "POST", body: form });
      assert.equal(accepted.status, 202);
      const receipt = await accepted.json() as { submissionId: string; attachments: unknown[] };
      assert.equal(receipt.submissionId, "main-api-multipart");
      assert.equal(receipt.attachments.length, 2);

      let result: { status?: string; outcome?: { action?: string; bugUrl?: string } } = {};
      for (let attempt = 0; attempt < 50; attempt++) {
        const response = await fetch(base + "/api/v1/zentao-bugs-events/submissions/main-api-multipart");
        assert.equal(response.status, 200);
        result = await response.json() as typeof result;
        if (result.status === "analyzed") break;
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      assert.equal(result.status, "analyzed");
      assert.equal(result.outcome?.action, "create_bug");
      assert.equal(result.outcome?.bugUrl, "https://zentao.example/bug-view-42.html");

      const unsupported = await fetch(base + "/api/v1/zentao-bugs-events/submissions",
        { method: "POST", headers: { "content-type": "text/plain" }, body: "invalid" });
      assert.equal(unsupported.status, 415);
      assert.deepEqual(await unsupported.json(), { error: "use application/json or multipart/form-data" });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });
});
