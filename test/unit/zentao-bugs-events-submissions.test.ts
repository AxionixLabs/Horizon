import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AiTextRequest } from "../../src/ai/types.js";
import { AiLogAnalyzer } from "../../src/zentao-bugs-events/ai-log-analysis.js";
import { HttpZentaoBugsClient, ZentaoProductResolutionError } from "../../src/zentao-bugs-events/client.js";
import { DingTalkLogSubmissionNotifier, DingTalkLogSubmissionUserDirectory }
  from "../../src/zentao-bugs-events/dingtalk-webhook.js";
import type { LogAnalyzer } from "../../src/zentao-bugs-events/log-analysis.js";
import { ZentaoBugsEventsService } from "../../src/zentao-bugs-events/service.js";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import { submissionBugRequest } from "../../src/zentao-bugs-events/submission-bug.js";
import { LogSubmissionConflict, ZentaoBugSubmissionService } from "../../src/zentao-bugs-events/submission-service.js";
import type { LogAnalysisDraft, LogSubmissionRecord, ZentaoAttachmentCategory, ZentaoBugAttachment,
  ZentaoBugsClient } from "../../src/zentao-bugs-events/types.js";

function attachment(category: ZentaoAttachmentCategory, fileName: string, content: string,
  mediaType = category === "log" ? "text/plain" : "application/octet-stream"): ZentaoBugAttachment {
  return { category, fileName, mediaType, contentBase64: Buffer.from(content).toString("base64") };
}

const analysis: LogAnalysisDraft = {
  analysisType: "deterministic",
  title: "Test failure",
  summary: "Test summary",
  steps: [],
  actualResult: "failed",
  expectedResult: "passed",
  suspectedCause: "test",
  confidence: 0.8,
  applicationAttribution: { observedPids: [], probability: 0.9, reason: "test", evidence: [], competingCauses: [] },
  routing: { action: "create_bug", threshold: 0.9, reason: "test" },
  evidence: [],
  warnings: [],
  lineCount: 1,
  redacted: false,
  truncated: false,
};

const input = {
  submissionId: "phone-log-001",
  submissionSource: "manual_review" as const,
  token: "private-zentao-token",
  productID: 1,
  assignedTo: "tester",
  type: "codeerror",
  fileName: "phone.log",
  content: "11-02 10:00:00.000 100 100 E App: failed",
};

const oneClickPrompt = "请分析 NEEWER Studio 的异常并生成缺陷。";

async function until(service: ZentaoBugSubmissionService, status: string, submissionId = input.submissionId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const value = await service.read(submissionId);
    if (value?.status === status) return value;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.fail(`submission did not reach ${status}`);
}

describe("ZenTao log submissions", () => {
  it("acknowledges before analysis and exposes the result through polling without persisting the token", async () => {
    let complete!: (value: LogAnalysisDraft) => void;
    const analyzer: LogAnalyzer = { analyze: () => new Promise(resolve => { complete = resolve; }) };
    const repository = new InMemoryLogSubmissionRepository();
    const service = new ZentaoBugSubmissionService(repository, analyzer);

    const accepted = await service.submit(input);
    assert.equal(accepted.status, "queued");
    assert.equal(accepted.submissionId, input.submissionId);
    assert.equal(accepted.submissionSource, "manual_review");
    await until(service, "analyzing");
    const stored = await repository.read(input.submissionId);
    assert.ok(stored);
    assert.equal(stored.source.submissionSource, "manual_review");
    assert.doesNotMatch(JSON.stringify(stored), /private-zentao-token/);

    complete(analysis);
    const completed = await until(service, "analyzed");
    assert.equal(completed.analysis?.title, analysis.title);
    assert.equal(completed.error, undefined);
    await service.close();
  });

  it("persists a safe failure status and preserves submission idempotency", async () => {
    const analyzer: LogAnalyzer = { async analyze() { throw new Error("private upstream failure"); } };
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(), analyzer);

    assert.equal((await service.submit(input)).status, "queued");
    const failed = await until(service, "failed");
    assert.equal(failed.error, "AI log analysis unavailable");
    assert.doesNotMatch(JSON.stringify(failed), /private upstream failure|private-zentao-token/);
    const duplicate = await service.submit({ ...input, token: "refreshed-token" });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.status, "failed");
    await assert.rejects(service.submit({ ...input, content: "different" }), LogSubmissionConflict);
    await service.close();
  });

  it("automatically creates a routed BUG and exposes its title and browser link through polling", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    let receivedToken = "";
    let receivedTitle = "";
    let receivedFiles: string[] = [];
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { return { id: 1, name: "Product" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { return { created: true, bugId: 4588 }; },
      async createBugWithFiles(bug, attachments, token) {
        receivedToken = token;
        receivedTitle = bug.title;
        receivedFiles = attachments.map(file => file.fileName);
        return { created: true, bugId: 4588,
          attachments: attachments.map(file => ({ attached: true as const, fileName: file.fileName })) };
      },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(repository, { analyze: async () => analysis }, client);

    assert.equal((await service.submit(input)).status, "queued");
    const completed = await until(service, "analyzed");

    assert.deepEqual(completed.outcome, {
      action: "create_bug",
      title: "Test failure",
      bugId: 4588,
      bugUrl: "https://zentao.example/bug-view-4588.html",
      attachments: [{ attached: true, fileName: "phone.log" }],
    });
    assert.equal(receivedToken, "private-zentao-token");
    assert.equal(receivedTitle, "Test failure");
    assert.deepEqual(receivedFiles, ["phone.log"]);
    assert.doesNotMatch(JSON.stringify(await repository.read(input.submissionId)), /private-zentao-token/);
    await service.close();
  });

  it("returns the no-ticket reason when analysis routes the submission to DingTalk", async () => {
    const notify = { ...analysis,
      routing: { action: "notify_dingtalk" as const, threshold: 0.9 as const,
        reason: "指定应用直接归因概率不足90%" } };
    let created = false;
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser(token) {
        assert.equal(token, "private-zentao-token");
        return { account: "tester", name: "测试员" };
      },
      async resolveProduct() { return { id: 1, name: "Product" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { created = true; return { created: true, bugId: 1 }; },
      async createBugWithFiles() { created = true; return { created: true, bugId: 1, attachments: [] }; },
      async attachFiles() { return []; },
    };
    const notifications: Array<{ title: string; reason: string; userId: string }> = [];
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(),
      { analyze: async () => notify }, client, { async notify(value) {
        notifications.push(value);
        return { status: "accepted", occurredAt: "2026-11-03T06:00:00.000Z", userId: value.userId };
      } }, { async resolveUserId(name) {
        assert.equal(name, "测试员");
        return "ding-user-123";
      } });

    await service.submit(input);
    const completed = await until(service, "analyzed");

    assert.deepEqual(completed.outcome, { action: "notify_dingtalk", reason: "指定应用直接归因概率不足90%",
      notification: { status: "accepted", occurredAt: "2026-11-03T06:00:00.000Z", userId: "ding-user-123" } });
    assert.deepEqual(notifications,
      [{ title: "Test failure", reason: "指定应用直接归因概率不足90%", userId: "ding-user-123" }]);
    assert.equal(created, false);
    await service.close();
  });

  it("requires the ZenTao token", async () => {
    const service = new ZentaoBugSubmissionService();
    await assert.rejects(service.submit({ ...input, token: "" }), { field: "token" });
    await service.close();
  });

  it("requires a recognized submission source and treats it as idempotent input", async () => {
    const service = new ZentaoBugSubmissionService();
    const withoutSource = { ...input } as Record<string, unknown>;
    delete withoutSource.submissionSource;
    await assert.rejects(service.submit(withoutSource), { field: "submissionSource" });
    await assert.rejects(service.submit({ ...input, submissionSource: "automatic" }), { field: "submissionSource" });
    await service.submit(input);
    await assert.rejects(service.submit({ submissionId: input.submissionId, submissionSource: "ai_one_click",
      token: input.token, prompt: oneClickPrompt,
      attachments: [attachment("log", "phone.log", input.content),
        attachment("screen_recording", "recording.mp4", "video"),
        attachment("screenshot", "screen.png", "image", "image/png")] }), LogSubmissionConflict);
    await service.close();
  });

  it("keeps manual review and AI one-click inputs separate", async () => {
    const service = new ZentaoBugSubmissionService();
    await assert.rejects(service.submit({ ...input, prompt: oneClickPrompt }), { field: "prompt" });
    const oneClick = { submissionId: "one-click-invalid", submissionSource: "ai_one_click", token: "token",
      attachments: [attachment("log", "phone.log", "log"),
        attachment("screen_recording", "recording.mp4", "video"),
        attachment("screenshot", "screen.png", "image", "image/png")] };
    await assert.rejects(service.submit(oneClick), { field: "prompt" });
    await assert.rejects(service.submit({ ...oneClick, productID: 1, prompt: oneClickPrompt }), { field: "productID" });
    await assert.rejects(service.submit({ ...oneClick, prompt: oneClickPrompt,
      attachments: oneClick.attachments.filter(file => file.category !== "screenshot") }),
    { field: "attachments.screenshot" });
    await service.close();
  });

  it("analyzes every log attachment but only stores recording metadata in the public result", async () => {
    let analyzedContent = "";
    let analyzedFileName = "";
    let analyzedPrompt = "";
    let resolvedToken = "";
    const analyzer: LogAnalyzer = { analyze(content, fileName, context) {
      analyzedContent = content;
      analyzedFileName = fileName;
      analyzedPrompt = context.prompt?.content ?? "";
      return analysis;
    } };
    const repository = new InMemoryLogSubmissionRepository();
    const resolver = { async resolveProduct(prompt: string, token: string) {
      assert.equal(prompt, oneClickPrompt);
      resolvedToken = token;
      return { id: 19, name: "Studio" };
    },
    bugViewUrl(id: number) { return `https://zentao.example/bug-view-${id}.html`; },
    async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
    async resolveAssignee() { return undefined; },
    async createBugWithFiles(_bug: unknown, files: ZentaoBugAttachment[]) {
      return { created: true as const, bugId: 4589,
        attachments: files.map(file => ({ attached: true as const, fileName: file.fileName })) };
    } };
    const service = new ZentaoBugSubmissionService(repository, analyzer, resolver);
    const attachments = [
      attachment("log", "before.log", "first log"),
      attachment("screen_recording", "recording.mp4", "binary-video", "video/mp4"),
      attachment("screenshot", "screen.png", "binary-image", "image/png"),
      attachment("log", "after.log", "second log"),
    ];

    const accepted = await service.submit({ submissionId: "multi-001", submissionSource: "ai_one_click", token: "token",
      prompt: oneClickPrompt, attachments });
    const completed = await until(service, "analyzed", "multi-001");
    assert.equal(accepted.attachments.length, 4);
    assert.equal(accepted.submissionSource, "ai_one_click");
    assert.deepEqual(accepted.prompt?.openedBuild, ["trunk"]);
    assert.equal(accepted.prompt?.targetApplication, "Studio");
    assert.deepEqual(accepted.product, { id: 19, name: "Studio" });
    assert.equal(resolvedToken, "token");
    assert.ok(!("content" in accepted.prompt!));
    assert.ok(accepted.attachments.every(file => !("contentBase64" in file)));
    assert.match(analyzedContent, /first log/);
    assert.match(analyzedContent, /second log/);
    assert.doesNotMatch(analyzedContent, /binary-video/);
    assert.equal(analyzedFileName, "before.log, after.log");
    assert.equal(analyzedPrompt, oneClickPrompt);
    assert.equal(completed.attachments[1]?.category, "screen_recording");
    assert.equal((await repository.read("multi-001"))?.attachments.length, 4);
    assert.equal((await repository.read("multi-001"))?.prompt?.content, oneClickPrompt);
    assert.equal((await repository.read("multi-001"))?.source.productID, 19);
    await service.close();
  });

  it("requires one log attachment and unique file names", async () => {
    const service = new ZentaoBugSubmissionService();
    await assert.rejects(service.submit({ submissionSource: "manual_review", token: "token", productID: 1,
      attachments: [attachment("screen_recording", "recording.mp4", "video")] }), { field: "attachments.log" });
    await assert.rejects(service.submit({ submissionSource: "manual_review", token: "token", productID: 1, attachments: [
      attachment("log", "same.log", "one"), attachment("other", "SAME.LOG", "two"),
    ] }), { field: "attachments.fileName" });
    await service.close();
  });
});

describe("DingTalk log routing webhook", () => {
  it("sends the fixed relayhub event contract without exposing the connector URL", async () => {
    let requestedUrl = "";
    let requestedInit: RequestInit | undefined;
    const notifier = new DingTalkLogSubmissionNotifier("https://connector.dingtalk.com/webhook/flow/test-flow", 1_000,
      async (url, init) => {
        requestedUrl = String(url);
        requestedInit = init;
        return Response.json({ success: true });
      });

    const receipt = await notifier.notify({ title: "【待确认】未发现明确异常", reason: "指定应用归因概率不足90%",
      userId: "ding-user-123" });
    const payload = JSON.parse(String(requestedInit?.body)) as Record<string, unknown>;

    assert.equal(requestedUrl, "https://connector.dingtalk.com/webhook/flow/test-flow");
    assert.equal(requestedInit?.method, "POST");
    assert.equal(new Headers(requestedInit?.headers).get("content-type"), "application/json");
    assert.deepEqual({ ...payload, occurredAt: "<timestamp>" }, {
      eventId: "relayhub",
      occurredAt: "<timestamp>",
      schemaVersion: 1,
      level: "warning",
      eventType: "zentao_bug_not_created",
      source: "relayhub",
      title: "【待确认】未发现明确异常",
      userId: "ding-user-123",
      content: "• 指定应用归因概率不足90%",
    });
    assert.equal(receipt.status, "accepted");
    assert.equal(receipt.occurredAt, payload.occurredAt);
    assert.equal(receipt.userId, "ding-user-123");
  });

  it("rejects unsafe URLs and failed connector receipts with safe errors", async () => {
    assert.throws(() => new DingTalkLogSubmissionNotifier("https://example.com/webhook/flow/test"),
      /ZENTAO_BUGS_NOTIFY_WEBHOOK_URL/);
    const notifier = new DingTalkLogSubmissionNotifier("https://connector.dingtalk.com/webhook/flow/test-flow", 1_000,
      async () => Response.json({ errcode: 1, errmsg: "private upstream failure" }));

    await assert.rejects(notifier.notify({ title: "title", reason: "reason", userId: "ding-user-123" }),
      (error: unknown) => error instanceof Error
        && error.message === "DingTalk log submission notification was not accepted"
        && !error.message.includes("private upstream failure"));
  });

  it("accepts only one DingTalk userId for the exact ZenTao real name", async () => {
    const queries: string[] = [];
    let closed = 0;
    const directory = new DingTalkLogSubmissionUserDirectory(
      "https://mcp-gw.dingtalk.com/server/contact?key=test-key", (_url, _signal) => ({
        async initialize() {},
        async searchUserIdsByName(name) { queries.push(name); return ["ding-user-123"]; },
        async close() { closed++; },
      }));

    assert.equal(await directory.resolveUserId("测试员"), "ding-user-123");
    assert.deepEqual(queries, ["测试员"]);
    assert.equal(closed, 1);

    const ambiguous = new DingTalkLogSubmissionUserDirectory(
      "https://mcp-gw.dingtalk.com/server/contact?key=test-key", () => ({
        async initialize() {},
        async searchUserIdsByName() { return ["one", "two"]; },
        async close() { closed++; },
      }));
    await assert.rejects(ambiguous.resolveUserId("同名用户"), /DingTalk user identity unavailable/);
    assert.equal(closed, 2);
  });
});

describe("ZenTao source-specific log analysis", () => {
  it("uses the one-click prompt as bounded context without changing the fixed output contract", async () => {
    const requests: AiTextRequest[] = [];
    const analyzer = new AiLogAnalyzer(async request => {
      requests.push(request);
      return { id: "analysis", model: "test", apiStyle: "responses", text: JSON.stringify({
        title: "连接失败", summary: "应用连接失败", steps: ["点击连接"], actualResult: "连接失败",
        expectedResult: "连接成功", suspectedCause: "连接异常", confidence: 0.9, evidenceLineNumbers: [1],
        ...(request.instructions?.includes("# 移动端缺陷日志智能分析器") ? { assignedTo: "陈仕奇" } : {}),
        applicationProbability: 0.95, applicationAttributionReason: "目标应用直接抛出异常",
        attributionEvidenceLineNumbers: [1], competingCauses: [], warnings: [],
      }) };
    });
    const prompt = { content: oneClickPrompt, targetApplication: "Studio",
      openedBuild: ["trunk"] as ["trunk"], sha256: "prompt-hash" };
    const log = "11-02 10:00:00.000 100 100 E com.neewer.app: FATAL EXCEPTION";

    const analyzed = await analyzer.analyze(log, "phone.log", { submissionSource: "ai_one_click", prompt });
    await analyzer.analyze(log, "phone.log", { submissionSource: "manual_review" });

    assert.equal(analyzed.routing.action, "create_bug");
    assert.equal(analyzed.assignedTo, "陈仕奇");
    assert.match(requests[0]!.input, /提单提示词/);
    assert.match(requests[0]!.input, /com\.neewer\.app/);
    assert.match(requests[0]!.instructions ?? "", /# 移动端缺陷日志智能分析器/);
    assert.match(requests[0]!.instructions ?? "", /必须严格包含以下14个字段/);
    assert.match(requests[0]!.instructions ?? "", /所有平台的开发人员配置为同一姓名时，必须填写该姓名/);
    assert.doesNotMatch(requests[1]!.input, /提单提示词/);
    assert.doesNotMatch(requests[1]!.instructions ?? "", /# 移动端缺陷日志智能分析器/);
  });
});

describe("ZenTao request credentials", () => {
  const bug = { productID: 1, title: "Request token test", openedBuild: ["trunk"], severity: 3, pri: 3,
    steps: "<p>Original steps</p>" };

  it("resolves the longest unique product name from a complete multi-line prompt", async () => {
    const requests: Array<{ url: URL; token: string }> = [];
    const request: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      requests.push({ url, token: new Headers(init?.headers).get("token") ?? "" });
      const page = url.searchParams.get("pageID");
      return Response.json({ status: "success", pager: { pageTotal: 2 }, products: page === "1"
        ? [{ id: 18, name: "Studio Tablet" }, { id: 19, name: "Studio" }]
        : [{ id: 20, name: "NEEWER Home" }] });
    };
    const client = new HttpZentaoBugsClient({ url: "http://192.168.2.246/zentao/api.php/v1/products/" }, request);

    const prompt = `${"请结合以下上下文分析日志。".repeat(20)}\n目标应用可能是 NEEWER Studio Tablet，版本为 trunk。`;
    assert.deepEqual(await client.resolveProduct(prompt, "request-token"), { id: 18, name: "Studio Tablet" });
    assert.deepEqual(requests.map(item => item.url.searchParams.get("pageID")), ["1", "2"]);
    assert.ok(requests.every(item => item.url.pathname === "/zentao/api.php/v2/products"));
    assert.ok(requests.every(item => item.token === "request-token"));
  });

  it("rejects ambiguous product aliases instead of guessing a product ID", async () => {
    const request: typeof fetch = async () => Response.json({ status: "success", products:
      [{ id: 18, name: "Studio" }, { id: 19, name: "STUDIO" }] });
    const client = new HttpZentaoBugsClient({ url: "https://zentao.example/api.php/v2/bugs" }, request);

    await assert.rejects(client.resolveProduct("Studio", "request-token"),
      (error: unknown) => error instanceof ZentaoProductResolutionError && error.code === "unmatched");
  });

  it("distinguishes a rejected request token from product endpoint failures", async () => {
    const client = new HttpZentaoBugsClient({ url: "https://zentao.example/api.php/v2/bugs" },
      async () => Response.json({ error: "Unauthorized" }, { status: 401 }));

    await assert.rejects(client.resolveProduct("Studio", "rejected-token"),
      (error: unknown) => error instanceof ZentaoProductResolutionError && error.code === "unauthorized");
  });

  it("resolves one exact ZenTao real name to its account without guessing", async () => {
    const requests: Array<{ url: URL; token: string }> = [];
    const request: typeof fetch = async (input, init) => {
      requests.push({ url: new URL(String(input)), token: new Headers(init?.headers).get("token") ?? "" });
      return Response.json({ status: "success", pager: { pageTotal: 1 }, users: [
        { id: 1, account: "chenshiq", realname: "陈仕奇", deleted: "0" },
        { id: 2, account: "chen-other", realname: "陈仕奇（外部）", deleted: "0" },
        { id: 3, account: "deleted", realname: "陈仕奇", deleted: "1" },
      ] });
    };
    const client = new HttpZentaoBugsClient({ url: "http://192.168.2.246/zentao/api.php/v1/products/" }, request);

    assert.deepEqual(await client.resolveAssignee("陈仕奇", "request-token"),
      { account: "chenshiq", name: "陈仕奇" });
    assert.equal(requests[0]?.url.pathname, "/zentao/api.php/v2/users");
    assert.equal(requests[0]?.token, "request-token");
    assert.equal(await client.resolveAssignee("不存在", "request-token"), undefined);
  });

  it("resolves the real name of the user represented by the request token", async () => {
    let requestedUrl = "";
    let requestedToken = "";
    const client = new HttpZentaoBugsClient({ url: "http://192.168.2.246/zentao/api.php/v1/products/" },
      async (input, init) => {
        requestedUrl = String(input);
        requestedToken = new Headers(init?.headers).get("token") ?? "";
        return Response.json({ profile: { id: 105, account: "chenshiq", realname: "陈仕奇", deleted: "0" } });
      });

    assert.deepEqual(await client.resolveCurrentUser("request-token"),
      { account: "chenshiq", name: "陈仕奇" });
    assert.equal(requestedUrl, "http://192.168.2.246/zentao/api.php/v1/user");
    assert.equal(requestedToken, "request-token");
  });

  it("turns the AI assignee name into the ZenTao account used by BUG creation", async () => {
    const record: LogSubmissionRecord = {
      submissionId: "ai-assignee", receivedAt: "2026-11-03T00:00:00.000Z", sha256: "submission-hash",
      source: { productID: 26, productName: "NEEWER Home AI", submissionSource: "ai_one_click", severity: 3, pri: 3 },
      prompt: { content: oneClickPrompt, targetApplication: "NEEWER Home AI", openedBuild: ["trunk"],
        sha256: "prompt-hash" },
      attachments: [], status: "analyzed", analysis: { ...analysis, assignedTo: "陈仕奇" },
    };
    let resolvedName = "", resolvedToken = "";
    const request = await submissionBugRequest(record, "request-token", {
      async resolveAssignee(name, token) {
        resolvedName = name;
        resolvedToken = token;
        return { account: "chenshiq", name: "陈仕奇" };
      },
    });

    assert.equal(resolvedName, "陈仕奇");
    assert.equal(resolvedToken, "request-token");
    assert.equal(request.assignedTo, "chenshiq");
    assert.equal(request.productID, 26);
  });

  it("requires and passes the caller token separately from the BUG payload", async () => {
    let receivedToken = "";
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { return { id: 1, name: "Product" }; },
      async resolveAssignee() { return undefined; },
      async createBug(_input, token) {
        receivedToken = token;
        return { created: true, bugId: 42 };
      },
      async createBugWithFiles() {
        return { created: true, bugId: 42, attachments: [{ attached: true, fileName: "phone.log", fileId: 43 }] };
      },
      async attachFiles() { return [{ attached: true, fileName: "phone.log" }]; },
    };
    const service = new ZentaoBugsEventsService(client);

    assert.deepEqual(await service.create({ ...bug, token: "caller-token" }), { created: true, bugId: 42 });
    assert.equal(receivedToken, "caller-token");
    assert.throws(() => service.create(bug), { field: "token" });
  });

  it("uses the current caller token only in the upstream header", async () => {
    const requests: Array<{ headers: Headers; body: string }> = [];
    const request: typeof fetch = async (_url, init) => {
      requests.push({ headers: new Headers(init?.headers), body: String(init?.body) });
      return new Response(JSON.stringify({ status: "success", id: requests.length }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({ url: "https://zentao.example/api.php/v2/bugs" }, request);

    await client.createBug(bug, "first-caller-token");
    await client.createBug(bug, "second-caller-token");

    assert.deepEqual(requests.map(item => item.headers.get("token")), ["first-caller-token", "second-caller-token"]);
    assert.ok(requests.every(item => !item.body.includes("caller-token")));
  });

  it("creates through a private ZenTao v1 product endpoint with the caller token", async () => {
    let requestedUrl = "";
    let requestedBody = "";
    let requestedToken = "";
    const request: typeof fetch = async (url, init) => {
      requestedUrl = String(url);
      requestedBody = String(init?.body);
      requestedToken = new Headers(init?.headers).get("token") ?? "";
      return new Response(JSON.stringify({ id: 43 }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBug(bug, "v1-caller-token"), { created: true, bugId: 43 });
    assert.equal(requestedUrl, "http://192.168.2.246/zentao/api.php/v1/products/1/bugs");
    assert.equal(requestedToken, "v1-caller-token");
    assert.equal(JSON.parse(requestedBody).productID, undefined);
  });

  it("creates a v21 BUG with categorized attachments in one multipart files[] request", async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const attachments = [
      attachment("log", "phone.log", "log content"),
      attachment("screen_recording", "recording.mp4", "video content", "video/mp4"),
      attachment("screenshot", "screen.png", "image content", "image/png"),
    ];
    const request: typeof fetch = async (url, init) => {
      requests.push({ url: String(url), init });
      const files = { 8877: { id: 8877, title: "phone.log" }, 8878: { id: 8878, title: "recording.mp4" },
        8879: { id: 8879, title: "screen.png" } };
      const response = requests.length === 1 ? { result: "success", id: 4578 }
        : requests.length === 2 ? { id: 4578, files }
          : requests.length === 3 ? { status: "success" }
            : { id: 4578, files, steps: '<p>Original steps</p><img src="/zentao/file-read-8879.png" />' };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBugWithFiles(bug, attachments, "attachment-token"),
      { created: true, bugId: 4578, attachments: [
        { attached: true, fileName: "phone.log", fileId: 8877 },
        { attached: true, fileName: "recording.mp4", fileId: 8878 },
        { attached: true, fileName: "screen.png", fileId: 8879 },
      ], richText: { embedded: true, screenshotFileIds: [8879] } });
    assert.equal(client.bugViewUrl(4578), "http://192.168.2.246/zentao/bug-view-4578.html");
    assert.deepEqual(requests.map(item => item.url), [
      "http://192.168.2.246/zentao/bug-create-1--.json",
      "http://192.168.2.246/zentao/api.php/v1/bugs/4578",
      "http://192.168.2.246/zentao/bug-edit-4578.json",
      "http://192.168.2.246/zentao/api.php/v1/bugs/4578",
    ]);
    const create = requests[0]!;
    const headers = new Headers(create.init?.headers);
    const form = create.init?.body as FormData;
    assert.equal(headers.get("token"), "attachment-token");
    assert.equal(headers.get("referer"), "http://192.168.2.246/zentao/bug-create-1--.html");
    assert.equal(headers.get("x-requested-with"), "XMLHttpRequest");
    assert.equal(create.init?.method, "POST");
    assert.match(new Request(create.url, create.init).headers.get("content-type") ?? "", /^multipart\/form-data; boundary=/);
    assert.equal(form.get("product"), "1");
    assert.deepEqual(form.getAll("files[]").map(file => (file as File).name),
      ["phone.log", "recording.mp4", "screen.png"]);
    assert.deepEqual(form.getAll("files[]").map(file => (file as File).type), ["text/plain", "video/mp4", "image/png"]);
    assert.deepEqual(form.getAll("openedBuild[]"), ["trunk"]);
    assert.equal(form.get("title"), "Request token test");
    const update = requests[2]!.init?.body as FormData;
    const updateSteps = String(update.get("steps"));
    assert.match(updateSteps, /Original steps/);
    assert.match(updateSteps, /<img src="\/zentao\/file-read-8879\.png" alt="screen\.png" \/>/);
    assert.doesNotMatch(updateSteps, /8877|8878/);
    assert.equal(update.get("title"), "Request token test");
    assert.equal(new Headers(requests[2]!.init?.headers).get("referer"),
      "http://192.168.2.246/zentao/bug-edit-4578.html");
  });

  it("keeps the created BUG result when screenshot rich-text embedding fails", async () => {
    let call = 0;
    const request: typeof fetch = async () => {
      call++;
      if (call === 1) return new Response(JSON.stringify({ result: "success", id: 4580 }), { status: 200 });
      if (call === 2) return new Response(JSON.stringify({ id: 4580,
        files: { 8890: { id: 8890, title: "screen.png" } } }), { status: 200 });
      return new Response(JSON.stringify({ status: "fail" }), { status: 500 });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBugWithFiles(bug,
      [attachment("screenshot", "screen.png", "image content", "image/png")], "attachment-token"), {
      created: true,
      bugId: 4580,
      attachments: [{ attached: true, fileName: "screen.png", fileId: 8890 }],
      richText: { embedded: false, screenshotFileIds: [8890] },
    });
    assert.equal(call, 3);
  });

  it("associates a temporary v21 upload with an existing BUG through one token session", async () => {
    const requests: Array<{ url: string; method: string; body: BodyInit | null | undefined }> = [];
    const request: typeof fetch = async (url, init) => {
      requests.push({ url: String(url), method: init?.method ?? "", body: init?.body });
      const response = requests.length === 1 ? { id: 8878 }
        : requests.length === 2 ? { id: 4581 }
          : { id: 4581, files: { 8878: { id: 8878, title: "phone.log" } } };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.attachFiles(4581, [attachment("log", "phone.log", "log content")], "attachment-token"),
      [{ attached: true, fileName: "phone.log", fileId: 8878 }]);
    assert.deepEqual(requests.map(item => [item.method, item.url]), [
      ["POST", "http://192.168.2.246/zentao/api.php/v1/files"],
      ["PUT", "http://192.168.2.246/zentao/api.php/v1/bugs/4581"],
      ["GET", "http://192.168.2.246/zentao/api.php/v1/bugs/4581"],
    ]);
    const upload = requests[0]!.body as FormData;
    const uid = upload.get("uid");
    assert.equal((upload.get("imgFile") as File).name, "phone.log");
    assert.equal(JSON.parse(String(requests[1]!.body)).uid, uid);
  });

  it("does not report attachment success unless the BUG exposes the uploaded file", async () => {
    let call = 0;
    const request: typeof fetch = async () => {
      call++;
      const response = call === 1 ? { id: 8878 } : call === 2 ? { id: 4581 } : { id: 4581, files: [] };
      return new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    await assert.rejects(client.attachFiles(4581, [attachment("log", "phone.log", "log content")], "attachment-token"),
      /attachment could not be verified/);
    assert.equal(call, 3);
  });
});
