import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import type { AiTextRequest, AiTextResult } from "../../src/ai/types.js";
import type { Config } from "../../src/config.js";
import type { RelayModule } from "../../src/core/module.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { createZentaoBugsEventsModule } from "../../src/zentao-bugs-events/module.js";
import { submissionBugRequest } from "../../src/zentao-bugs-events/submission-bug.js";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import type { ZentaoBugsClient } from "../../src/zentao-bugs-events/types.js";
import { AiError } from "../../src/ai/errors.js";


const config: Config = {
  host: "127.0.0.1", port: 8000, dingTalkAccessToken: "token", dingTalkSecret: "secret", timeoutMs: 1000,
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://127.0.0.1:6379",
    attempts: 1, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://platform:platform@127.0.0.1/platform" },
  access: { trustedWebhookIps: ["127.0.0.1"] },
};

const aiResult: AiTextResult = {
  id: "analysis-1", model: "test", apiStyle: "responses",
  text: JSON.stringify({
    title: "【待确认】连接失败", pri: 2, severity: 1, summary: "应用连接失败", steps: ["点击连接"], actualResult: "连接失败",
    expectedResult: "连接成功", suspectedCause: "连接异常", confidence: 0.95, evidenceLineNumbers: [1],
    assignedTo: "",
    applicationProbability: 0.25, applicationAttributionReason: "目标应用直接故障证据不足",
    attributionEvidenceLineNumbers: [1], competingCauses: [], warnings: [],
  }),
};
const aiRequests: AiTextRequest[] = [];

function resultFor(request: AiTextRequest): AiTextResult {
  if (!request.input.endsWith("以下是按原始行号标记的脱敏日志摘录：\n")) return aiResult;
  const output = JSON.parse(aiResult.text) as Record<string, unknown>;
  return { ...aiResult, text: JSON.stringify({ ...output, evidenceLineNumbers: [],
    attributionEvidenceLineNumbers: [], warnings: ["本次未提供日志，仅依据用户提示词分析。"] }) };
}

const aiModule: RelayModule = {
  name: "test-ai",
  register({ capabilities }) {
    return capabilities.register({ name: "ai.text.generate", access: "action", description: "Test AI",
      inputSchema: { type: "object" }, async execute(input) {
        const request = input as AiTextRequest;
        aiRequests.push(request);
        return resultFor(request);
      } });
  },
};

const client: ZentaoBugsClient = {
  bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
  async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
  async resolveProduct() { return { id: 1, name: "Product" }; },
  async resolveAssignee() { return undefined; },
  async createBug() { return { created: true, bugId: 42 }; },
  async createBugWithFiles(_input, attachments) {
    const visibleAttachments = attachments.flatMap((attachment, index) =>
      attachment.role === "defect_screenshot" || attachment.role === "expected_screenshot" ? []
        : [{ attached: true as const, fileName: attachment.fileName,
          fileId: 100 + index, ...(attachment.role ? { role: attachment.role } : {}) }]);
    const screenshotFileIds = attachments.flatMap((attachment, index) =>
      attachment.role === "defect_screenshot" || attachment.role === "expected_screenshot" ? [100 + index] : []);
    return { created: true, bugId: 42,
      attachments: visibleAttachments,
      ...(screenshotFileIds.length ? { richText: { embedded: true, screenshotFileIds } } : {}) };
  },
  async attachFiles(_bugId, attachments) {
    return attachments.map(attachment => ({ attached: true, fileName: attachment.fileName }));
  },
};

describe("ZenTao BUG intake on the main API", () => {
  it("exposes persisted deadlines and deduplicates retry requests through the existing polling contract", async () => {
    let unavailable = true;
    const repository = new InMemoryLogSubmissionRepository();
    const app = createRelayApplication([{ name: "test-ai-recovery", register({ capabilities }) {
      return capabilities.register({ name: "ai.text.generate", description: "test", access: "action", inputSchema: {},
        execute(input) {
          if (unavailable) throw new AiError("timeout");
          return resultFor(input as AiTextRequest);
        } });
    } }, createZentaoBugsEventsModule({ url: "https://zentao.example/api.php/v2/bugs" }, client, repository)]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const send = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const poll = async (status: string) => {
      for (let i = 0; i < 100; i++) {
        const result = await (await fetch(`${base}/submissions/http-retry`)).json();
        if (result.status === status) return result;
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.fail(`did not reach ${status}`);
    };
    try {
      const response = await send("/submissions", { submissionId: "http-retry", submissionSource: "manual_review", token: "token", productID: 1 });
      assert.equal(response.status, 202);
      const accepted = await response.json(); assert.ok(accepted.queueDeadlineAt); assert.ok(accepted.serverNow);
      assert.equal((await poll("failed")).failure.code, "ai_timeout");
      unavailable = false;
      const retried = await Promise.all(Array.from({ length: 5 }, () => send("/submissions/http-retry/retry", { requestId: "click-1", token: "new-token" })));
      assert.ok(retried.every(item => item.status === 202 || item.status === 200));
      const completed = await poll("analyzed");
      assert.equal(completed.submissionId, "http-retry"); assert.equal(completed.receivedAt, accepted.receivedAt);
      assert.equal(completed.attempts.length, 2);
      assert.equal((await send("/submissions/http-retry/retry", { requestId: "click-1", token: "new-token" })).status, 200);
      assert.equal((await send("/submissions/http-retry/retry", {})).status, 400);
      assert.equal((await send("/submissions/http-retry/retry", { requestId: "new-click", token: "token" })).status, 409);
      assert.equal((await send("/submissions/missing/retry", { requestId: "click-1", token: "token" })).status, 404);
      assert.doesNotMatch(JSON.stringify(completed), /payload|new-token/);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await app.dispose();
    }
  });

  it("binds one-click and manual screenshot submissions to a unique visible project", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    const app = createRelayApplication([aiModule, createZentaoBugsEventsModule(
      { url: "https://zentao.example/api.php/v2/bugs" }, {
        ...client,
        async listProducts(token) {
          assert.equal(token, "caller");
          return ["Home", "Studio", "Neewer Studio", "Flash", "Mic"].map((name, id) => ({ name, id: id + 18 }));
        },
        async resolveProduct() { throw Error("selected project must bypass text matching"); },
      }, repository, undefined, async name => name === "Home"
        ? { prompt: "Home 业务知识", generate: async input => resultFor(input) } : undefined,
      async () => ["Home", "Studio", "Flash", "Mic", "Mic", "Unknown"]
        .map((name, id) => ({ id: String(id), name: "Neewer " + name, status: name === "Flash" ? "archived" : "active" })))]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const path = base + "/api/v1/iris/projects";
      assert.equal((await fetch(path)).status, 401);
      const response = await fetch(path, { headers: { "X-Zentao-Token": "caller" } });
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await response.json(), { items: ["Neewer Home"] });
      const body = { submissionId: "selected", submissionSource: "ai_one_click", token: "caller", prompt: "与 Studio 对比，连接失败" };
      const send = (projectName: string) => fetch(base + "/submissions", { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, projectName }) });
      for (const name of ["missing", "Home", "Neewer Mic", "Neewer Flash", "Neewer Unknown", " "]) {
        assert.equal((await send(name)).status, 400);
      }
      assert.equal((await fetch(base + "/submissions", { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, projectId: "0" }) })).status, 400);
      const form = new FormData();
      for (const [key, value] of Object.entries({ ...body, projectName: "Neewer Home" })) form.append(key, value);
      assert.equal((await fetch(base + "/submissions", { method: "POST", body: form })).status, 202);
      assert.equal((await repository.read("selected"))?.source.productID, 18);
      assert.equal((await repository.read("selected"))?.source.projectName, "Neewer Home");
      assert.ok((await send("Neewer Home")).ok);
      assert.equal((await repository.read("selected"))?.prompt?.targetApplication, "Home");
      assert.equal((await send("Neewer Studio")).status, 409);
      form.set("submissionId", "manual-selected");
      form.set("prompt", "平台：Desktop\r\n产品名称：Neewer Home\r\n2、安卓开发：张三\r\n补充说明：连接失败");
      form.set("submissionSource", "manual_review");
      form.set("echo", "true");
      form.append("files[]", new Blob(["original"], { type: "image/png" }), "defect.png");
      form.append("categories[]", "screenshot");
      form.append("attachmentRoles[]", "defect_screenshot");
      form.append("files[]", new Blob(["image"], { type: "image/png" }), "capture.png");
      form.append("categories[]", "screenshot");
      form.append("attachmentRoles[]", "reference_image");
      const manual = await fetch(base + "/submissions", { method: "POST", body: form });
      assert.equal(manual.status, 202, await manual.text());
      for (let attempt = 0; attempt < 100; attempt++) {
        if ((await repository.read("manual-selected"))?.decisionStatus) break;
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const record = await repository.read("manual-selected");
      assert.equal(record?.decisionStatus, "awaiting_confirmation");
      assert.equal(record?.analysis?.projectTemplateApplied, true);
      assert.equal(record?.source.productID, 18);
      assert.equal(record?.analysis?.assignedTo, "张三");
      const request = await submissionBugRequest(record!, "caller", {
        async resolveAssignee(name) { return name === "张三" ? { account: "zhangsan", name } : undefined; },
      });
      assert.equal(request.assignedTo, "zhangsan");
      assert.match(aiRequests.at(-1)!.input, /Home 业务知识/);
      assert.match(aiRequests.at(-1)!.input, /本次人工补充提示词/);
      const polled = await (await fetch(base + "/submissions/manual-selected")).json();
      assert.equal(polled.analysis.projectTemplateApplied, true);
      const pc = { ...body, submissionId: "pc-selected", submissionSource: "manual_review",
        projectName: "Neewer Home", fileName: "desktop.log", content: "connection failed" };
      assert.equal((await fetch(base + "/submissions", { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify(pc) })).status, 202);
      for (let attempt = 0; attempt < 100; attempt++) {
        if ((await repository.read("pc-selected"))?.decisionStatus) break;
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.equal((await repository.read("pc-selected"))?.analysis?.projectTemplateApplied, true);
      form.set("submissionId", "manual-conflict");
      form.set("productID", "19");
      assert.equal((await fetch(base + "/submissions", { method: "POST", body: form })).status, 400);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });

  it("accepts categorized multipart attachments on port 8000 and exposes the result for polling", async () => {
    aiRequests.length = 0;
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
      form.append("echo", "true");
      form.append("token", "request-zentao-token");
      form.append("assignedTo", "tester");
      form.append("productID", "1");
      form.append("prompt", "目标应用 Product，人工确认连接失败。");
      form.append("files[]", new Blob(["11-03 10:00:00 E App: FATAL EXCEPTION"], { type: "text/plain" }), "phone.log");
      form.append("categories[]", "log");
      form.append("attachmentRoles[]", "source_log");
      form.append("files[]", new Blob(["video-bytes"], { type: "video/mp4" }), "recording.mp4");
      form.append("categories[]", "screen_recording");
      form.append("attachmentRoles[]", "defect_recording");
      form.append("files[]", new Blob(["image-bytes"], { type: "image/png" }), "screen.png");
      form.append("categories[]", "screenshot");
      form.append("attachmentRoles[]", "defect_screenshot");
      form.append("files[]", new Blob(["expected-image"], { type: "image/png" }), "expected.png");
      form.append("categories[]", "screenshot");
      form.append("attachmentRoles[]", "expected_screenshot");
      form.append("files[]", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
        { type: "image/png" }), "reference.png");
      form.append("categories[]", "screenshot");
      form.append("attachmentRoles[]", "reference_image");
      const accepted = await fetch(base + "/submissions", { method: "POST", body: form });
      assert.equal(accepted.status, 202);
      const receipt = await accepted.json() as { submissionId: string; attachments: Array<{ role?: string }> };
      assert.equal(receipt.submissionId, "main-api-multipart");
      assert.deepEqual(receipt.attachments.map(attachment => attachment.role),
        ["source_log", "defect_recording", "defect_screenshot", "expected_screenshot", "reference_image"]);

      let result: { status?: string; decisionStatus?: string; analysisRevision?: number; analysis?: { applicationAttribution?: { probability?: number };
        routing?: { action?: string; reason?: string } }; outcome?: { action?: string; bugUrl?: string;
          attachments?: Array<{ role?: string }>; richText?: { embedded?: boolean; screenshotFileIds?: number[] } } } = {};
      for (let attempt = 0; attempt < 50; attempt++) {
        const response = await fetch(base + "/submissions/main-api-multipart");
        assert.equal(response.status, 200);
        result = await response.json() as typeof result;
        if (result.status === "analyzed") break;
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      assert.equal(result.status, "analyzed");
      assert.equal(result.analysis?.applicationAttribution?.probability, 0.25);
      assert.equal(result.analysis?.routing?.action, "create_bug");
      assert.equal(result.decisionStatus, "awaiting_confirmation");
      assert.equal((result as { echo?: boolean }).echo, true);
      assert.equal(result.analysisRevision, 1);
      assert.equal(aiRequests[0]?.images?.length, 1);
      assert.match(aiRequests[0]?.input ?? "", /目标应用 Product，人工确认连接失败/);
      assert.match(aiRequests[0]?.input ?? "", /reference\.png（reference_image/);
      assert.doesNotMatch(aiRequests[0]?.input ?? "", /screen\.png|expected\.png/);
      assert.equal(result.outcome, undefined);
      const confirmedResponse = await fetch(base + "/submissions/main-api-multipart/confirm", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "create_bug", requestId: "main-confirm-001", analysisRevision: 1,
          token: "request-zentao-token" }),
      });
      assert.equal(confirmedResponse.status, 200);
      const confirmed = await confirmedResponse.json() as typeof result;
      assert.equal(confirmed.outcome?.action, "create_bug");
      assert.equal(confirmed.outcome?.bugUrl, "https://zentao.example/bug-view-42.html");
      assert.deepEqual(confirmed.outcome?.attachments?.map(attachment => attachment.role),
        ["source_log", "defect_recording"]);
      assert.deepEqual(confirmed.outcome?.richText, { embedded: true, screenshotFileIds: [102, 103] });

      const reanalyzed = await fetch(base + "/submissions/main-api-multipart/analyze",
        { method: "POST" });
      assert.equal(reanalyzed.status, 409);
      const status = await fetch(base + "/zentao-bugs-events/status",
        {});
      assert.equal(status.status, 200);
      assert.equal((await status.json() as { enabled?: boolean }).enabled, true);
      const created = await fetch(base + "/create-bugs", { method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "request-zentao-token", productID: 1, title: "直接创建测试",
          openedBuild: ["trunk"] }) });
      assert.equal(created.status, 201);
      assert.equal((await fetch(base + "/api/v1/zentao-bugs-events/submissions/main-api-multipart")).status, 404);

      const unsupported = await fetch(base + "/submissions",
        { method: "POST", headers: { "content-type": "text/plain" }, body: "invalid" });
      assert.equal(unsupported.status, 415);
      assert.deepEqual(await unsupported.json(), { error: "use application/json or multipart/form-data" });

      const withoutFiles = new FormData();
      withoutFiles.append("submissionId", "main-api-without-files");
      withoutFiles.append("submissionSource", "ai_one_click");
      withoutFiles.append("token", "request-zentao-token");
      withoutFiles.append("prompt", "请仅依据本次说明分析 Product 的连接异常。");
      const withoutFilesResponse = await fetch(base + "/submissions", { method: "POST", body: withoutFiles });
      assert.equal(withoutFilesResponse.status, 202);
      const withoutFilesReceipt = await withoutFilesResponse.json() as { attachments?: unknown[] };
      assert.deepEqual(withoutFilesReceipt.attachments, []);
      let withoutFilesResult: { status?: string; analysis?: { evidence?: unknown[]; warnings?: string[] } } = {};
      for (let attempt = 0; attempt < 50; attempt++) {
        const responseBody: unknown = await (await fetch(base + "/submissions/main-api-without-files")).json();
        withoutFilesResult = responseBody as typeof withoutFilesResult;
        if (withoutFilesResult.status === "analyzed") break;
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      assert.equal(withoutFilesResult.status, "analyzed");
      assert.deepEqual(withoutFilesResult.analysis?.evidence, []);
      assert.match(withoutFilesResult.analysis?.warnings?.join("\n") ?? "", /未提供日志/);

      const unknown = new FormData();
      unknown.append("submissionSource", "manual_review");
      unknown.append("token", "request-zentao-token");
      unknown.append("unexpectedField", "value");
      const rejected = await fetch(base + "/submissions",
        { method: "POST", body: unknown });
      assert.equal(rejected.status, 400);
      assert.deepEqual(await rejected.json(), { error: "Invalid log submission field: body.unexpectedField" });

      for (const [field, value] of [["type", "codeerror"], ["project", "2"], ["execution", "3"], ["story", "4"]]) {
        const removed = new FormData();
        removed.append("submissionSource", "manual_review");
        removed.append("token", "request-zentao-token");
        removed.append(field!, value!);
        const removedResponse = await fetch(base + "/submissions", { method: "POST", body: removed });
        assert.equal(removedResponse.status, 400);
        assert.deepEqual(await removedResponse.json(), { error: `Invalid log submission field: body.${field}` });
      }

      const mismatchedRoles = new FormData();
      mismatchedRoles.append("files[]", new Blob(["log"]), "phone.log");
      mismatchedRoles.append("categories[]", "log");
      mismatchedRoles.append("attachmentRoles[]", "source_log");
      mismatchedRoles.append("attachmentRoles[]", "other");
      const mismatched = await fetch(base + "/submissions",
        { method: "POST", body: mismatchedRoles });
      assert.equal(mismatched.status, 400);
      assert.deepEqual(await mismatched.json(), { error: "Invalid log submission field: attachmentRoles[]" });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });

  it("links a low-attribution AI submission to a direct manual follow-up", async () => {
    aiRequests.length = 0;
    const app = createRelayApplication([aiModule, createZentaoBugsEventsModule(
      { url: "https://zentao.example/api.php/v2/bugs" }, client, new InMemoryLogSubmissionRepository())]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const poll = async (submissionId: string) => {
      for (let attempt = 0; attempt < 50; attempt++) {
        const response = await fetch(`${base}/submissions/${submissionId}`);
        const value = await response.json() as { status?: string; decisionStatus?: string; analysisRevision?: number; previousSubmissionId?: string;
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
      first.append("attachmentRoles[]", "source_log");
      first.append("files[]", new Blob(["video"], { type: "video/mp4" }), "recording.mp4");
      first.append("categories[]", "screen_recording");
      first.append("attachmentRoles[]", "defect_recording");
      first.append("files[]", new Blob(["image"], { type: "image/png" }), "screen.png");
      first.append("categories[]", "screenshot");
      first.append("attachmentRoles[]", "defect_screenshot");
      first.append("files[]", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
        { type: "image/png" }), "ai-reference.png");
      first.append("categories[]", "screenshot");
      first.append("attachmentRoles[]", "reference_image");
      assert.equal((await fetch(base + "/submissions",
        { method: "POST", body: first })).status, 202);
      const firstResult = await poll("http-ai-first");
      assert.equal(firstResult.analysis?.pri, 3);
      assert.equal(firstResult.outcome, undefined);
      assert.equal(firstResult.decisionStatus, "awaiting_confirmation");
      assert.equal(aiRequests[0]?.images?.length, 1);
      assert.match(aiRequests[0]?.input ?? "", /目标应用 Product，缺陷发生在点击连接后/);
      assert.match(aiRequests[0]?.input ?? "", /ai-reference\.png（reference_image/);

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
      manual.append("attachmentRoles[]", "source_log");
      manual.append("files[]", new Blob(["video"], { type: "video/mp4" }), "confirmed.mp4");
      manual.append("categories[]", "screen_recording");
      manual.append("attachmentRoles[]", "defect_recording");
      manual.append("files[]", new Blob(["image"], { type: "image/png" }), "confirmed.png");
      manual.append("categories[]", "screenshot");
      manual.append("attachmentRoles[]", "defect_screenshot");
      manual.append("files[]", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
        { type: "image/png" }), "manual-reference.png");
      manual.append("categories[]", "screenshot");
      manual.append("attachmentRoles[]", "reference_image");
      assert.equal((await fetch(base + "/submissions",
        { method: "POST", body: manual })).status, 202);
      const manualResult = await poll("http-manual-second");
      assert.equal(manualResult.previousSubmissionId, "http-ai-first");
      assert.equal(manualResult.analysis?.routing?.action, "create_bug");
      assert.equal(manualResult.outcome, undefined);
      assert.equal(manualResult.decisionStatus, "awaiting_confirmation");
      assert.equal(aiRequests[1]?.images?.length, 1);
      assert.match(aiRequests[1]?.input ?? "", /打开设备页，选择设备并点击连接，设备立即断开/);
      assert.match(aiRequests[1]?.input ?? "", /manual-reference\.png（reference_image/);
      assert.match(aiRequests[1]?.input ?? "", /必须结合本次人工补充提示词分析/);
      const manualConfirm = await fetch(base + "/submissions/http-manual-second/confirm", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "create_bug", requestId: "manual-confirm-001",
          analysisRevision: manualResult.analysisRevision, token: "request-zentao-token" }),
      });
      assert.equal(manualConfirm.status, 200);
      const manualCreated = await manualConfirm.json() as typeof manualResult;
      assert.equal(manualCreated.outcome?.action, "create_bug");
      assert.equal(manualCreated.outcome?.bugUrl, "https://zentao.example/bug-view-42.html");
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });
});
