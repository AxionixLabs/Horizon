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
import { ZentaoProductResolutionError } from "../../src/zentao-bugs-events/client.js";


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

  it("matches Iris local names exactly, respects PC products and freezes both hits and misses", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    const template = { id: "light", name: "Studio A", platform: "Android", productID: 77, productName: "Studio",
      assignedTo: "qa.owner", pri: 1, titlePrefix: "【灯光】", prompt: "独立模板正文", enabled: true };
    let templates = [template, { ...template, id: "hidden", productID: 99, name: "Hidden" },
      { ...template, id: "off", enabled: false, name: "Off" },
      { ...template, id: "a", name: "Duplicate" }, { ...template, id: "b", productID: 18, name: "Duplicate" }];
    let lookups = 0;
    let timeout = false;
    const app = createRelayApplication([aiModule, createZentaoBugsEventsModule(
      { url: "https://zentao.example/api.php/v2/bugs" }, {
        ...client,
        async listProducts(token) {
          if (token === "expired") throw new ZentaoProductResolutionError("unauthorized");
          if (token === "offline") throw new ZentaoProductResolutionError("unavailable");
          return [{ id: 77, name: "Studio" }, { id: 18, name: "Home" },
            { id: 88, name: "NEEWER Home AI" }, { id: 89, name: "Studio A" },
            { id: 90, name: "Demo" }, { id: 91, name: "DEMO" }];
        },
        async resolveProduct(prompt) {
          assert.equal(prompt, "本地说明 Home");
          return { id: 18, name: "Home" };
        },
      }, repository, undefined, async product => ({ prompt: product === "Home" ? "Home 项目规则" : product === "Studio" ? "Studio 项目规则" : undefined,
        generate: async request => {
          if (timeout) throw new AiError("timeout");
          aiRequests.push(request);
          return resultFor(request);
        },
        instructions: { ai_one_click: "全局自动", manual_review: "全局人工" } }),
      async () => [{ name: "Home", id: "home", status: "active" }],
      async () => { lookups++; return templates; })]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/submissions";
    const input = { token: "caller", submissionSource: "ai_one_click", prompt: "本地说明 Home" };
    const post = (body: unknown, path = "") => fetch(base + path, { method: "POST", ...(body instanceof FormData
      ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    async function check(id: string, body: Record<string, string>, hit: boolean, multipart = false, productID = hit ? 77 : 18) {
      const payload = { ...input, submissionId: id, ...body };
      const form = new FormData();
      for (const [key, value] of Object.entries(payload)) form.append(key, value);
      const response = await post(multipart ? form : payload);
      assert.equal(response.status, 202, await response.text());
      for (let i = 0; i < 150; i++) {
        const record = await repository.read(id);
        if (record?.status !== "analyzed") {
          await new Promise(resolve => setTimeout(resolve, 10));
          continue;
        }
        assert.equal(record.source.productID, productID);
        const usesProject = !hit && productID === 18;
        assert.equal(record.analysis?.projectTemplateApplied, hit || usesProject);
        assert.equal(record.analysis?.pri, hit ? 1 : 3);
        assert.equal(record.analysis?.assignedTo, hit ? "qa.owner" : undefined);
        assert.equal(record.analysis?.title, hit ? "【灯光】连接失败" : "【待确认】连接失败");
        const request = aiRequests.at(-1)!;
        assert.match(request.instructions ?? "", /全局/);
        assert.ok(request.input.replaceAll("\r\n", "\n").includes(body.prompt ?? input.prompt));
        assert.equal(request.input.split("Home 项目规则").length - 1, usesProject ? 1 : 0);
        assert.doesNotMatch(request.input, /Studio 项目规则/);
        assert.equal(request.input.split("独立模板正文").length - 1, hit ? 1 : 0);
        return;
      }
      assert.fail("Analysis did not complete for " + id);
    }
    try {
      for (const templateName of ["", " ", "a\nb", "a\rb", "a\0b", "a".repeat(81), 1, null, ["Studio A"]]) {
        assert.equal((await post({ ...input, templateName })).status, 400);
      }
      for (const conflict of [{ templateId: "light" }, { previousSubmissionId: "original", submissionSource: "manual_review" }]) {
        assert.equal((await post({ ...input, templateName: "Studio A", ...conflict })).status, 400);
      }
      const form = new FormData();
      for (const [key, value] of Object.entries(input)) form.append(key, value);
      form.set("templateName", "");
      assert.equal((await post(form)).status, 400);
      form.set("templateName", "Studio A");
      form.append("templateName", "Studio A");
      assert.equal((await post(form)).status, 400);
      assert.equal((await post({ ...input, templateName: "Studio A", projectName: "missing" })).status, 400);
      assert.equal((await post({ ...input, templateName: "Studio A", token: "expired" })).status, 401);
      assert.equal((await post({ ...input, templateName: "Studio A", token: "offline" })).status, 502);
      await check("exact", { templateName: " Studio A " }, true, true);
      await check("screenshot", { submissionSource: "manual_review", templateName: "Neewer Home AI",
        prompt: "平台：Desktop\n补充说明：点击发送后页面无响应" }, false, true, 88);
      await check("home-ios", { templateName: "Neewer Home", os: "ios" }, false, true);
      await check("home-manual", { templateName: "Neewer Home", submissionSource: "manual_review" }, false, true);
      await check("product-priority", { templateName: "NEEWER Home AI" }, false, false, 88);
      await check("miss-0", { templateName: "studio A" }, false, false, 89);
      for (const [n, templateName] of ["Studio  A", "Studio-A", "NEEWER Studio A", "Hidden", "Off", "Duplicate",
        "Demo", "Home AI", "NEEWER Home AI 回归"].entries()) {
        await check("fallback-" + n, { templateName }, false);
      }
      const pc = { submissionSource: "manual_review", projectName: "Home" };
      await check("pc-product", { ...pc, templateName: "Neewer Home AI" }, false, true);
      await check("pc", { ...pc, templateName: "Studio A" }, false, true);
      await check("pc-duplicate", { ...pc, templateName: "Duplicate" }, false);
      await check("manual", { submissionSource: "manual_review", templateName: "Studio A" }, true);
      timeout = true;
      assert.equal((await post({ ...input, submissionId: "name-retry", templateName: "studio A" })).status, 202);
      for (let i = 0; i < 100 && (await repository.read("name-retry"))?.status !== "failed"; i++)
        await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal((await repository.read("name-retry"))?.failure?.code, "ai_timeout");
      timeout = false;
      templates = [{ ...template, name: "studio A" }];
      const before = lookups;
      assert.ok((await post({ requestId: "retry", token: "caller" }, "/name-retry/retry")).ok);
      for (let i = 0; i < 100 && (await repository.read("name-retry"))?.status !== "analyzed"; i++)
        await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal((await repository.read("name-retry"))?.analysis?.projectTemplateApplied, false);
      assert.equal((await post({ ...input, submissionId: "exact", templateName: "studio A" })).status, 409);
      assert.equal((await post({ ...input, submissionId: "miss-0" })).status, 409);
      assert.ok((await post({ ...input, submissionId: "miss-0", templateName: "studio A" })).ok);
      for (const [id, hit] of [["exact", true], ["miss-0", false]] as const) {
        assert.ok((await post({ action: "reanalyze", requestId: "again", analysisRevision: 1, remark: "再次检查" },
          "/" + id + "/confirm")).ok);
        assert.equal((await repository.read(id))?.analysis?.projectTemplateApplied, hit);
        const linked = { submissionSource: "manual_review", previousSubmissionId: id };
        await check("linked-" + id, linked, hit, false, hit ? 77 : 89);
        assert.ok((await post({ ...input, ...linked, submissionId: "linked-" + id })).ok);
      }
      assert.equal(lookups, before);
      await check("new", { templateName: "studio A" }, true);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
  });

  it("selects a visible independent template by ID and freezes it across reanalysis", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    const template = { id: "studio-a", name: "灯光", platform: "Android", productID: 77, productName: "旧名称",
      assignedTo: "qa.owner", pri: 1, titlePrefix: "【灯光】", prompt: "仅分析控制面板", enabled: true };
    let createdFor: string | undefined;
    const app = createRelayApplication([aiModule, createZentaoBugsEventsModule(
      { url: "https://zentao.example/api.php/v2/bugs" }, {
        ...client,
        async listProducts(token) { return token === "caller" ? [{ id: 77, name: "新产品" }] : []; },
        async resolveProduct() { throw Error("unexpected text lookup"); },
        async createBugWithFiles(input, attachments, token) {
          createdFor = input.assignedTo;
          return client.createBugWithFiles(input, attachments, token);
        },
        async resolveAssignee(name) { return name === "qa.owner" ? { account: name, name: "测试员" } : undefined; },
      }, repository, undefined, undefined, async () => { throw Error("unexpected project lookup"); },
      async () => [template, { ...template, id: "disabled", enabled: false }, { ...template, id: "hidden", productID: 78 }])]);
    await app.initialize();
    const server = createRelayServer(config, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const headers = { "X-Zentao-Token": "caller" };
    const send = (path: string, body: unknown) => fetch(base + "/submissions" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const input = { submissionId: "independent", submissionSource: "manual_review", token: "caller",
      templateId: template.id, remark: "保存后报错 P4" };
    async function waitForAnalysis(revision: number) {
      for (let attempt = 0; attempt < 150; attempt++) {
        const record = await repository.read(input.submissionId);
        if (record?.status === "analyzed" && record.analysisRevision === revision) return record;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw Error("Analysis did not complete");
    }
    try {
      const root = base + "/api/v1/iris/";
      assert.equal((await fetch(root + "templates")).status, 401);
      assert.deepEqual(await (await fetch(root + "products", { headers })).json(), { items: [{ id: 77, name: "新产品" }] });
      const directory = await fetch(root + "templates", { headers });
      assert.equal(directory.headers.get("cache-control"), "no-store");
      assert.deepEqual(await directory.json(), { items: [{ id: "studio-a", name: "灯光", platform: "Android",
        productID: 77, productName: "新产品", titlePrefix: "【灯光】", pri: 1 }] });
      for (const change of [{ templateId: "disabled" }, { templateId: "hidden" }, { token: "other" },
        { projectName: "Home" }, { productID: 77 }, { prompt: "冲突" }]) {
        assert.equal((await send("", { ...input, ...change })).status, 400);
      }
      const form = new FormData();
      for (const [key, value] of Object.entries(input)) form.set(key, value);
      assert.equal((await fetch(base + "/submissions", { method: "POST", body: form })).status, 202);
      const first = await waitForAnalysis(1);
      assert.equal(first.source.productID, 77);
      assert.equal(first.source.productName, "新产品");
      assert.equal(first.analysis?.title, "【灯光】连接失败");
      assert.equal(first.analysis?.assignedTo, "qa.owner");
      assert.equal(first.analysis?.pri, 1);
      assert.equal(first.analysis?.projectTemplateApplied, true);
      assert.match(aiRequests.at(-1)!.input, /仅分析控制面板/);
      assert.doesNotMatch(await (await fetch(base + "/submissions/independent")).text(), /仅分析控制面板/);
      template.enabled = false;
      template.titlePrefix = "【新标签】";
      template.prompt = "新模板";
      assert.ok((await send("", input)).ok);
      assert.equal((await send("", { ...input, templateId: "different" })).status, 409);
      assert.equal((await send("", { ...input, submissionId: "new" })).status, 400);
      assert.ok((await send("/independent/confirm", { requestId: "remark", action: "reanalyze",
        analysisRevision: 1, remark: "重新检查" })).ok);
      const second = await waitForAnalysis(2);
      assert.equal(second.analysis?.title, first.analysis?.title);
      assert.match(aiRequests.at(-1)!.input, /仅分析控制面板/);
      assert.equal((await submissionBugRequest(second, "caller", {
        async resolveAssignee(account) { return { name: "测试员", account }; },
      })).assignedTo, "qa.owner");
      assert.ok((await send("/independent/confirm", { requestId: "confirm", action: "create_bug",
        analysisRevision: 2, token: "caller", assignedTo: "other.owner" })).ok);
      assert.equal(createdFor, "other.owner");
      assert.equal((await repository.read("independent"))?.ticketTemplate?.assignedTo, "qa.owner");
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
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
      form.set("os", "android");
      form.set("submitterName", "统计测试员");
      form.set("submitterAccount", "iris-stats-test");
      const versions = { testVersion: "3.4.2", osVersion: "Android 15" };
      form.set("testVersion", " 3.4.2 ");
      form.set("osVersion", versions.osVersion);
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
      for (const invalid of ["bad\n", "x".repeat(65)]) {
        form.set("osVersion", invalid);
        assert.equal((await fetch(base + "/submissions", { method: "POST", body: form })).status, 400);
      }
      form.set("osVersion", versions.osVersion);
      const accepted = await fetch(base + "/submissions", { method: "POST", body: form });
      assert.equal(accepted.status, 202);
      const receipt = await accepted.json() as { submissionId: string; os?: string; precondition?: unknown; attachments: Array<{ role?: string }> };
      assert.equal(receipt.submissionId, "main-api-multipart");
      assert.deepEqual(receipt.precondition, versions);
      assert.deepEqual(receipt.attachments.map(attachment => attachment.role),
        ["source_log", "defect_recording", "defect_screenshot", "expected_screenshot", "reference_image"]);

      let result: { os?: string; precondition?: unknown; status?: string; decisionStatus?: string; analysisRevision?: number; analysis?: { applicationAttribution?: { probability?: number };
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
      assert.deepEqual(result.precondition, versions);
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
      assert.deepEqual(confirmed.precondition, versions);
      assert.deepEqual([receipt.os, result.os, confirmed.os], ["android", "android", "android"]);
      assert.doesNotMatch(JSON.stringify([receipt, result, confirmed, aiRequests]), /统计测试员|iris-stats-test/);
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
