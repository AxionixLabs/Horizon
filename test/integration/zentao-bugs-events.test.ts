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
    title: "【待确认】连接失败", pri: 2, summary: "应用连接失败", steps: ["点击连接"], actualResult: "连接失败",
    expectedResult: "连接成功", suspectedCause: "连接异常", confidence: 0.95, evidenceLineNumbers: [1],
    assignedTo: "",
    applicationProbability: 0.25, applicationAttributionReason: "目标应用直接故障证据不足",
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
      form.append("assignedTo", "tester");
      form.append("productID", "1");
      form.append("prompt", "目标应用 Product，人工确认连接失败。");
      form.append("files[]", new Blob(["11-03 10:00:00 E App: FATAL EXCEPTION"], { type: "text/plain" }), "phone.log");
      form.append("categories[]", "log");
      form.append("files[]", new Blob(["video-bytes"], { type: "video/mp4" }), "recording.mp4");
      form.append("categories[]", "screen_recording");
      form.append("files[]", new Blob(["image-bytes"], { type: "image/png" }), "screen.png");
      form.append("categories[]", "screenshot");
      const accepted = await fetch(base + "/api/v1/zentao-bugs-events/submissions", { method: "POST", body: form });
      assert.equal(accepted.status, 202);
      const receipt = await accepted.json() as { submissionId: string; attachments: unknown[] };
      assert.equal(receipt.submissionId, "main-api-multipart");
      assert.equal(receipt.attachments.length, 3);

      let result: { status?: string; analysis?: { applicationAttribution?: { probability?: number };
        routing?: { action?: string; reason?: string } }; outcome?: { action?: string; bugUrl?: string } } = {};
      for (let attempt = 0; attempt < 50; attempt++) {
        const response = await fetch(base + "/api/v1/zentao-bugs-events/submissions/main-api-multipart");
        assert.equal(response.status, 200);
        result = await response.json() as typeof result;
        if (result.status === "analyzed") break;
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      assert.equal(result.status, "analyzed");
      assert.equal(result.analysis?.applicationAttribution?.probability, 0.25);
      assert.equal(result.analysis?.routing?.action, "create_bug");
      assert.match(result.analysis?.routing?.reason ?? "", /人工筛选提交/);
      assert.equal(result.outcome?.action, "create_bug");
      assert.equal(result.outcome?.bugUrl, "https://zentao.example/bug-view-42.html");

      const unsupported = await fetch(base + "/api/v1/zentao-bugs-events/submissions",
        { method: "POST", headers: { "content-type": "text/plain" }, body: "invalid" });
      assert.equal(unsupported.status, 415);
      assert.deepEqual(await unsupported.json(), { error: "use application/json or multipart/form-data" });

      const unknown = new FormData();
      unknown.append("submissionSource", "manual_review");
      unknown.append("token", "request-zentao-token");
      unknown.append("unexpectedField", "value");
      const rejected = await fetch(base + "/api/v1/zentao-bugs-events/submissions",
        { method: "POST", body: unknown });
      assert.equal(rejected.status, 400);
      assert.deepEqual(await rejected.json(), { error: "Invalid log submission field: body.unexpectedField" });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });

  it("links a low-attribution AI submission to a direct manual follow-up", async () => {
    const app = createRelayApplication([aiModule, createZentaoBugsEventsModule(
      { url: "https://zentao.example/api.php/v2/bugs" }, client, new InMemoryLogSubmissionRepository())]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const poll = async (submissionId: string) => {
      for (let attempt = 0; attempt < 50; attempt++) {
        const response = await fetch(`${base}/api/v1/zentao-bugs-events/submissions/${submissionId}`);
        const value = await response.json() as { status?: string; previousSubmissionId?: string;
          analysis?: { pri?: number; steps?: string[]; routing?: { action?: string } };
          outcome?: { action?: string; steps?: string[]; bugUrl?: string } };
        if (value.status === "analyzed") return value;
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      assert.fail(`submission ${submissionId} did not finish`);
    };
    try {
      const first = new FormData();
      first.append("submissionId", "http-ai-first");
      first.append("submissionSource", "ai_one_click");
      first.append("token", "request-zentao-token");
      first.append("assignedTo", "tester");
      first.append("prompt", "目标应用 Product，缺陷发生在点击连接后。");
      first.append("files[]", new Blob(["11-03 10:00:00 E App: connection failed"],
        { type: "text/plain" }), "phone.log");
      first.append("categories[]", "log");
      first.append("files[]", new Blob(["video"], { type: "video/mp4" }), "recording.mp4");
      first.append("categories[]", "screen_recording");
      first.append("files[]", new Blob(["image"], { type: "image/png" }), "screen.png");
      first.append("categories[]", "screenshot");
      assert.equal((await fetch(base + "/api/v1/zentao-bugs-events/submissions",
        { method: "POST", body: first })).status, 202);
      const firstResult = await poll("http-ai-first");
      assert.equal(firstResult.analysis?.pri, 2);
      assert.equal(firstResult.outcome?.action, "notify_dingtalk");
      assert.deepEqual(firstResult.outcome?.steps, ["点击连接"]);

      const manual = new FormData();
      manual.append("submissionId", "http-manual-second");
      manual.append("previousSubmissionId", "http-ai-first");
      manual.append("submissionSource", "manual_review");
      manual.append("token", "request-zentao-token");
      manual.append("assignedTo", "tester");
      manual.append("productID", "1");
      manual.append("prompt", "打开设备页，选择设备并点击连接，设备立即断开。");
      manual.append("files[]", new Blob(["11-03 10:00:00 E App: connection failed"],
        { type: "text/plain" }), "confirmed.log");
      manual.append("categories[]", "log");
      manual.append("files[]", new Blob(["video"], { type: "video/mp4" }), "confirmed.mp4");
      manual.append("categories[]", "screen_recording");
      manual.append("files[]", new Blob(["image"], { type: "image/png" }), "confirmed.png");
      manual.append("categories[]", "screenshot");
      assert.equal((await fetch(base + "/api/v1/zentao-bugs-events/submissions",
        { method: "POST", body: manual })).status, 202);
      const manualResult = await poll("http-manual-second");
      assert.equal(manualResult.previousSubmissionId, "http-ai-first");
      assert.equal(manualResult.analysis?.routing?.action, "create_bug");
      assert.equal(manualResult.outcome?.action, "create_bug");
      assert.equal(manualResult.outcome?.bugUrl, "https://zentao.example/bug-view-42.html");
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });
});
