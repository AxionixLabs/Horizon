import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AiTextRequest } from "../../src/ai/types.js";
import { AiError } from "../../src/ai/errors.js";
import { AiLogAnalyzer, InvalidAiLogAnalysis } from "../../src/zentao-bugs-events/ai-log-analysis.js";
import { HttpZentaoBugsClient, ZentaoProductResolutionError } from "../../src/zentao-bugs-events/client.js";
import { DingTalkLogSubmissionNotifier, DingTalkLogSubmissionUserDirectory }
  from "../../src/zentao-bugs-events/dingtalk-webhook.js";
import type { LogAnalyzer } from "../../src/zentao-bugs-events/log-analysis.js";
import { ZentaoBugsEventsService } from "../../src/zentao-bugs-events/service.js";
import { MAX_LOG_BYTES, parseLogSubmission, parseLogSubmissionDecision } from "../../src/zentao-bugs-events/submission-payload.js";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import { parseZentaoBugCreateInput } from "../../src/zentao-bugs-events/payload.js";
import { submissionBugRequest } from "../../src/zentao-bugs-events/submission-bug.js";
import { LogSubmissionConflict, LogSubmissionExpiredError, ZentaoBugSubmissionService } from "../../src/zentao-bugs-events/submission-service.js";
import type { LogAnalysisDraft, LogSubmissionRecord, ZentaoAttachmentCategory, ZentaoAttachmentRole, ZentaoBugAttachment,
  ZentaoBugsClient } from "../../src/zentao-bugs-events/types.js";

function attachment(category: ZentaoAttachmentCategory, fileName: string, content: string,
  mediaType = category === "log" ? "text/plain" : "application/octet-stream",
  role?: ZentaoAttachmentRole): ZentaoBugAttachment {
  return { category, ...(role ? { role } : {}), fileName, mediaType,
    contentBase64: Buffer.from(content).toString("base64") };
}

const analysis: LogAnalysisDraft = {
  analysisType: "deterministic",
  title: "Test failure",
  pri: 2,
  severity: 3,
  summary: "Test summary",
  steps: ["点击连接"],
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
  it("maps client OS values independently of version text and rejects invalid values", () => {
    const create = { token: "test", productID: 1, title: "test", openedBuild: ["trunk"] };
    for (const [os, expected] of Object.entries({ android: "android", ios: "ios", windows: "windows",
      macos: "osx", linux: "linux", other: "others" })) {
      const parsed = parseLogSubmission({ ...input, os: " " + os.toUpperCase() + " " });
      assert.equal(parsed.os, os);
      assert.equal(parseZentaoBugCreateInput({ ...create, os: parsed.os }).bug.os, expected);
    }
    assert.equal(parseLogSubmission({ ...input, os: " ", osVersion: "Android 15", testVersion: "2" }).os, undefined);
    assert.equal("os" in parseZentaoBugCreateInput(create).bug, false);
    for (const os of ["android\n", "constructor", "Android 15", 42, null]) {
      assert.throws(() => parseLogSubmission({ ...input, os }), { field: "os" });
      assert.throws(() => parseZentaoBugCreateInput({ ...create, os }), { field: "os" });
    }
  });

  it("validates both versions independently and treats incomplete pairs as absent", () => {
    const decision = { action: "create_bug", requestId: "versions", analysisRevision: 1, token: "token" };
    for (const field of ["testVersion", "osVersion"]) {
      for (const invalid of ["x".repeat(65), "x\r", "\nx", "a\0b", 123]) {
        assert.throws(() => parseLogSubmission({ ...input, [field]: invalid }), { field });
        assert.throws(() => parseLogSubmissionDecision({ ...decision, editedPrecondition: { [field]: invalid } }), { field });
      }
    }
    const testVersion = "📱".repeat(64);
    assert.deepEqual(parseLogSubmission({ ...input, testVersion, osVersion: " Android " }).precondition,
      { testVersion, osVersion: "Android" });
    assert.equal(parseLogSubmission({ ...input, testVersion }).precondition, null);
    assert.equal(parseLogSubmissionDecision({ ...decision, editedPrecondition: { testVersion, osVersion: " " } }).editedPrecondition, null);
    assert.throws(() => parseLogSubmissionDecision({ ...decision, action: "reanalyze", editedPrecondition: {} }));
  });

  it("validates a maximum-size Base64 log without overflowing the regular expression stack", () => {
    const contentBase64 = Buffer.alloc(MAX_LOG_BYTES, 0x61).toString("base64");

    const parsed = parseLogSubmission({
      submissionSource: "manual_review", token: "token", productID: 1,
      attachments: [{ category: "log", fileName: "maximum.log", contentBase64 }],
    });

    assert.equal(parsed.attachments[0]?.contentBase64.length, contentBase64.length);
  });

  it("defaults echo to true and accepts false for the normal automatic flow", () => {
    const common = { submissionSource: "manual_review" as const, token: "token", productID: 1,
      attachments: [attachment("log", "echo.log", "failure")] };
    assert.equal(parseLogSubmission(common).echo, true);
    assert.equal(parseLogSubmission({ ...common, echo: false }).echo, false);
    assert.throws(() => parseLogSubmission({ ...common, echo: "false" }), { field: "echo" });
  });

  it("accepts submissions without logs, screenshots or recordings", () => {
    const common = { submissionSource: "ai_one_click" as const, token: "token", prompt: oneClickPrompt };
    assert.deepEqual(parseLogSubmission(common).attachments, []);
    assert.deepEqual(parseLogSubmission({ ...common, attachments: [] }).attachments, []);
    for (const file of [
      attachment("log", "phone.log", "failure"),
      attachment("screen_recording", "recording.mp4", "video", "video/mp4"),
      attachment("screenshot", "screen.png", "image", "image/png"),
    ]) {
      assert.deepEqual(parseLogSubmission({ ...common, attachments: [file] }).attachments, [file]);
    }
  });

  it("analyzes a prompt-only submission with an empty log input", async () => {
    let receivedContent = "not-called";
    let receivedFileName = "not-called";
    const analyzer: LogAnalyzer = { analyze(content, fileName) {
      receivedContent = content;
      receivedFileName = fileName;
      return analysis;
    } };
    const workflowClient = {
      bugViewUrl(id: number) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { return { id: 1, name: "NEEWER Studio" }; },
      async resolveAssignee() { return { account: "tester", name: "测试员" }; },
      async createBugWithFiles(bug: { os?: string; steps?: string }) {
        assert.equal(bug.os, "osx");
        assert.doesNotMatch(bug.steps!, /前置条件/);
        return { created: true as const, bugId: 1, attachments: [] };
      },
    };
    const repository = new InMemoryLogSubmissionRepository();
    const service = new ZentaoBugSubmissionService(repository, analyzer, workflowClient);
    const request = { submissionId: "prompt-only", os: "macos", submissionSource: "ai_one_click",
      token: "token", prompt: oneClickPrompt, submitterName: " 张三 ", submitterAccount: " zhangsan " };
    const accepted = await service.submit(request);
    assert.deepEqual(accepted.attachments, []);
    assert.equal((await until(service, "analyzed", "prompt-only")).os, "macos");
    await assert.rejects(service.submit({ ...request, os: "ios" }), LogSubmissionConflict);
    assert.equal((await service.submit({ ...request, submitterAccount: "other" })).duplicate, true);
    const reanalysis = { action: "reanalyze", requestId: "again", analysisRevision: 1, remark: "补充步骤" };
    await service.confirm(request.submissionId, reanalysis);
    await service.confirm(request.submissionId, reanalysis);
    await service.confirm(request.submissionId, { action: "create_bug", requestId: "create", analysisRevision: 2,
      assignedTo: "tester", token: "token" });
    const rows = await repository.history("");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.submitterAccount, "zhangsan");
    assert.equal(rows[0]?.submitterName, "张三");
    assert.equal(rows[0]?.reanalysisCount, 1);
    assert.equal(rows[0]?.creationMode, "confirmed");
    assert.equal(receivedContent, "");
    assert.equal(receivedFileName, "");
    await service.close();
  });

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
    assert.equal(failed.error, "AI log analysis failed");
    assert.deepEqual(failed.failure, { stage: "analysis", code: "ai_analysis_failed",
      message: "AI log analysis failed", retryable: true });
    assert.doesNotMatch(JSON.stringify(failed), /private upstream failure|private-zentao-token/);
    const duplicate = await service.submit({ ...input, token: "refreshed-token" });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.status, "failed");
    await assert.rejects(service.submit({ ...input, content: "different" }), LogSubmissionConflict);
    await assert.rejects(service.submit({ ...input, productID: 2 }), LogSubmissionConflict);
    await service.close();
  });

  it("distinguishes model billing, timeout, incomplete output and JSON validation failures", async () => {
    const cases = [
      [new AiError("billing_error", 403), "ai_billing_unavailable",
        "AI model billing is unavailable; check the account balance", false, undefined],
      [new AiError("timeout"), "ai_timeout", "AI model analysis timed out before completion", true, undefined],
      [new AiError("incomplete_response"), "ai_provider_response_incomplete",
        "AI model response was incomplete", true, undefined],
      [new InvalidAiLogAnalysis("body", "invalid_json"), "ai_output_json_invalid",
        "AI model output is not valid JSON", true, undefined],
      [new InvalidAiLogAnalysis("actualResult"), "ai_output_schema_invalid",
        "AI analysis JSON validation failed at field: actualResult", true, "actualResult"],
    ] as const;
    for (const [thrown, code, message, retryable, field] of cases) {
      const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(), {
        async analyze() { throw thrown; },
      });
      const submissionId = `failure-${code}`;
      await service.submit({ ...input, submissionId });
      const failed = await until(service, "failed", submissionId);
      assert.equal(failed.error, message);
      assert.deepEqual(failed.failure, { stage: "analysis", code, message, retryable,
        ...(code === "ai_billing_unavailable" ? { diagnostics: { httpStatus: 403 } } : {}),
        ...(field ? { field } : {}) });
      await service.close();
    }
  });

  it("normalizes priority and notification steps in records written before the two-stage contract", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    const legacyAnalysis = { ...analysis } as Partial<LogAnalysisDraft>;
    delete legacyAnalysis.pri;
    await repository.save({
      submissionId: "legacy-analysis", receivedAt: "2026-11-02T00:00:00.000Z", sha256: "legacy-hash",
      source: { productID: 1, submissionSource: "ai_one_click", severity: 3, pri: 4 },
      attachments: [], status: "analyzed", analysis: legacyAnalysis,
      outcome: { action: "notify_dingtalk", reason: "需要人工确认" },
    } as unknown as LogSubmissionRecord);
    const service = new ZentaoBugSubmissionService(repository);

    const normalized = await service.read("legacy-analysis");

    assert.equal(normalized?.analysis?.pri, 3);
    assert.equal(normalized?.analysis?.severity, 3);
    assert.deepEqual(normalized?.outcome, { action: "notify_dingtalk", reason: "需要人工确认",
      steps: ["点击连接"] });
    await service.close();
  });

  it("waits for client confirmation before creating a routed BUG", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    let receivedToken = "";
    let receivedTitle = "";
    let receivedPriority = 0;
    let receivedSeverity = 0;
    let receivedSteps = "";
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
        receivedPriority = bug.pri;
        receivedSeverity = bug.severity;
        receivedSteps = String(bug.steps);
        receivedFiles = attachments.map(file => file.fileName);
        return { created: true, bugId: 4588,
          attachments: attachments.map(file => ({ attached: true as const, fileName: file.fileName })) };
      },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(repository, { analyze: async () => analysis }, client);

    assert.equal((await service.submit({ ...input, severity: 1 })).status, "queued");
    const completed = await until(service, "analyzed");
    assert.equal(completed.decisionStatus, "awaiting_confirmation");
    assert.equal(completed.analysisRevision, 1);
    assert.equal(completed.outcome, undefined);
    const confirmed = await service.confirm(input.submissionId, {
      action: "create_bug", requestId: "confirm-auto-create", analysisRevision: 1, token: "private-zentao-token",
      editedSteps: ["点击新的连接按钮"],
      editedActualResult: "1. 点击新的连接按钮后页面报错",
    });

    assert.deepEqual(confirmed?.outcome, {
      action: "create_bug",
      title: "Test failure",
      bugId: 4588,
      bugUrl: "https://zentao.example/bug-view-4588.html",
      attachments: [{ attached: true, fileName: "phone.log" }],
    });
    assert.equal(receivedToken, "private-zentao-token");
    assert.equal(receivedTitle, "Test failure");
    assert.equal(receivedPriority, 2);
    assert.equal(receivedSeverity, 3);
    assert.equal(confirmed?.editedSteps?.[0], "点击新的连接按钮");
    assert.equal(confirmed?.editedActualResult, "1. 点击新的连接按钮后页面报错");
    assert.equal(confirmed?.analysis?.steps[0], "点击连接");
    assert.match(receivedSteps, /点击新的连接按钮/);
    assert.match(receivedSteps, /点击新的连接按钮后页面报错/);
    assert.doesNotMatch(receivedSteps, /<li>点击连接<\/li>/);
    assert.deepEqual(receivedFiles, ["phone.log"]);
    assert.deepEqual((await repository.read(input.submissionId))?.editedSteps, ["点击新的连接按钮"]);
    assert.doesNotMatch(JSON.stringify(await repository.read(input.submissionId)), /private-zentao-token/);
    await service.close();
  });

  it("does not send DingTalk before client confirmation even when analysis routes away from BUG creation", async () => {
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

    assert.equal(completed.outcome, undefined);
    assert.equal(completed.decisionStatus, "awaiting_confirmation");
    assert.deepEqual(notifications, []);
    assert.equal(created, false);
    await service.submit({ ...input, submissionId: "normal-notify-flow", echo: false });
    const normal = await until(service, "analyzed", "normal-notify-flow");
    assert.equal(normal.echo, false);
    assert.equal(normal.outcome?.action, "notify_dingtalk");
    assert.equal(notifications.length, 1);
    await service.close();
  });

  it("supports adding, deleting and reordering edited operation steps", async () => {
    let receivedSteps = "";
    let created = false;
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { return { id: 1, name: "Product" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { created = true; return { created: true, bugId: 1 }; },
      async createBugWithFiles(bug) {
        created = true;
        receivedSteps = String(bug.steps);
        return { created: true, bugId: 1, attachments: [] };
      },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(),
      { analyze: async () => ({ ...analysis, steps: ["打开页面", "点击连接", "查看结果"], actualResult: "2. 点击连接后页面报错" }) }, client);

    const versions = { testVersion: "3.4.2", osVersion: "Android 15" };
    const request = { ...input, ...versions, submissionId: "edited-step-count" };
    await service.submit(request);
    await assert.rejects(service.submit({ ...request, testVersion: "other" }), LogSubmissionConflict);
    const completed = await until(service, "analyzed", "edited-step-count");
    const confirmed = await service.confirm("edited-step-count", {
      action: "create_bug", requestId: "edited-step-count-confirm", analysisRevision: completed.analysisRevision,
      token: "token", editedSteps: ["查看结果", "新增复现动作"],
      editedPrecondition: { testVersion: " <4> ", osVersion: "A&B" },
      editedActualResult: "2. 新增复现动作后页面报错",
      editedExpectedResult: "页面应显示新增复现动作后的正常结果",
    });
    assert.equal(created, true);
    assert.deepEqual(confirmed?.precondition, versions);
    assert.ok(receivedSteps.replace(/^<!--[^>]*-->/, "").startsWith("<p><strong>【前置条件】</strong><br />测试版本：&lt;4&gt;<br />系统版本：A&amp;B</p>"));
    assert.equal(confirmed?.editedSteps?.length, 2);
    assert.deepEqual(confirmed?.editedSteps, ["查看结果", "新增复现动作"]);
    assert.equal(confirmed?.editedActualResult, "2. 新增复现动作后页面报错");
    assert.equal(confirmed?.editedExpectedResult, "页面应显示新增复现动作后的正常结果");
    assert.match(receivedSteps, /<li>查看结果<\/li><li>新增复现动作<\/li>/);
    assert.match(receivedSteps, /2\. 新增复现动作后页面报错/);
    assert.match(receivedSteps, /页面应显示新增复现动作后的正常结果/);
    await service.close();
  });

  it("uses the normal automatic outcome flow when echo is false", async () => {
    let created = false;
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { return { id: 1, name: "Product" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { return { created: true, bugId: 1 }; },
      async createBugWithFiles(bug) {
        assert.equal(bug.os, "android");
        assert.ok(String(bug.steps).replace(/^<!--[^>]*-->/, "").startsWith("<p><strong>【前置条件】</strong><br />测试版本：3.4.2<br />系统版本：Android 15</p>"));
        created = true;
        return { created: true, bugId: 4588, attachments: [] };
      },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(),
      { analyze: async () => analysis }, client);
    const accepted = await service.submit({ submissionId: "normal-auto-flow", os: "android", testVersion: "3.4.2", osVersion: "Android 15", submissionSource: "ai_one_click",
      echo: false, token: "token", assignedTo: "tester", prompt: oneClickPrompt,
      attachments: [attachment("log", "phone.log", "failed"),
        attachment("screen_recording", "recording.mp4", "video"),
        attachment("screenshot", "screen.png", "image", "image/png")] });
    assert.equal(accepted.echo, false);
    const completed = await until(service, "analyzed", "normal-auto-flow");
    assert.equal(completed.echo, false);
    assert.equal(completed.decisionStatus, "created");
    assert.equal(completed.outcome?.action, "create_bug");
    assert.equal(created, true);
    await assert.rejects(service.confirm("normal-auto-flow", {
      action: "create_bug", requestId: "should-not-confirm", analysisRevision: 1, token: "token",
    }));
    await service.close();
  });

  it("requires the ZenTao token but accepts a missing assignee during analysis", async () => {
    const service = new ZentaoBugSubmissionService();
    await assert.rejects(service.submit({ ...input, token: "" }), { field: "token" });
    const withoutAssignee = { ...input, submissionId: "analysis-without-assignee" } as Record<string, unknown>;
    delete withoutAssignee.assignedTo;
    assert.equal((await service.submit(withoutAssignee)).status, "queued");
    assert.equal((await until(service, "analyzed", "analysis-without-assignee")).error, undefined);
    await service.close();
  });

  it("requires an assignee only when the analyzed submission creates a ZenTao BUG", async () => {
    let created = false;
    let analyses = 0;
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { return { id: 1, name: "Product" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { created = true; return { created: true, bugId: 1 }; },
      async createBugWithFiles() { created = true; return { created: true, bugId: 1, attachments: [] }; },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(),
      { analyze: async () => { analyses++; return analyses === 1 ? analysis : { ...analysis, assignedTo: "tester" }; } }, client);
    const withoutAssignee = { ...input, submissionId: "creation-without-assignee" } as Record<string, unknown>;
    delete withoutAssignee.assignedTo;

    assert.equal((await service.submit(withoutAssignee)).status, "queued");
    const analyzed = await until(service, "analyzed", "creation-without-assignee");
    await assert.rejects(service.confirm("creation-without-assignee", {
      action: "create_bug", requestId: "confirm-without-assignee", analysisRevision: analyzed.analysisRevision,
      token: "token",
    }), { field: "assignedTo" });
    const failed = await service.read("creation-without-assignee");
    assert.equal(failed?.failure?.field, "assignedTo");
    assert.equal(failed?.failure?.retryable, true);
    await assert.rejects(service.retry("creation-without-assignee", { requestId: "missing-assignee-1", token: "token" }), { field: "assignedTo" });
    await service.retry("creation-without-assignee", { requestId: "missing-assignee-2", token: "token", assignedTo: "tester" });
    const reanalyzed = await until(service, "analyzed", "creation-without-assignee");
    assert.equal(reanalyzed.analysis?.assignedTo, "tester");
    assert.equal(reanalyzed.attempts?.at(-1)?.operation, "reanalyze");
    assert.equal(analyses, 2);
    const confirmed = await service.confirm("creation-without-assignee", {
      action: "create_bug", requestId: "confirm-after-assignee", analysisRevision: reanalyzed.analysisRevision,
      token: "token",
    });
    assert.equal(confirmed?.outcome?.action, "create_bug");
    assert.equal(created, true);
    await service.close();
  });

  it("reanalyzes with the client remark and advances the analysis revision", async () => {
    const contexts: Array<Parameters<LogAnalyzer["analyze"]>[2]> = [];
    const repository = new InMemoryLogSubmissionRepository();
    const analyzer: LogAnalyzer = { analyze(_content, _fileName, context) {
      contexts.push(context);
      return { ...analysis, title: context.userRemark ? "备注后的缺陷" : analysis.title };
    } };
    const service = new ZentaoBugSubmissionService(repository, analyzer);

    const versions = { testVersion: "3.4.2", osVersion: "Android 15" };
    await service.submit({ ...input, ...versions, submissionId: "remark-reanalysis" });
    const first = await until(service, "analyzed", "remark-reanalysis");
    const second = await service.confirm("remark-reanalysis", {
      action: "reanalyze", requestId: "remark-001", analysisRevision: first.analysisRevision,
      remark: "用户补充：点击连接后设备立即断开。",
    });

    assert.equal(second?.decisionStatus, "awaiting_confirmation");
    assert.equal(second?.analysisRevision, 2);
    assert.deepEqual(second?.precondition, versions);
    const record = (await repository.read("remark-reanalysis"))!;
    const render = async (value: LogSubmissionRecord) =>
      (await submissionBugRequest(value, "token", { async resolveAssignee() { return undefined; } })).steps;
    const legacy = [
      "<p><strong>[操作步骤]</strong></p><ol><li>点击连接</li></ol>",
      "<p><strong>[实际结果]</strong></p><p>failed</p>",
      "<p><strong>[期望结果]</strong></p><p>passed</p>",
    ].join("<p><br /></p>");
    assert.equal(await render(record), "<p><strong>【前置条件】</strong><br />测试版本：3.4.2<br />系统版本：Android 15</p><p><br /></p>" + legacy);
    assert.equal(await render({ ...record, precondition: undefined }), legacy);
    assert.equal(await render({ ...record, editedPrecondition: null }), legacy);
    assert.equal(second?.analysis?.title, "备注后的缺陷");
    assert.equal(contexts[1]?.userRemark, "用户补充：点击连接后设备立即断开。");
    assert.equal(contexts[1]?.previousAnalysis?.title, analysis.title);
    await service.close();
  });

  it("expires a pending analysis and rejects confirmation", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    const service = new ZentaoBugSubmissionService(repository, { analyze: async () => analysis });
    await service.submit({ ...input, submissionId: "expired-analysis" });
    await until(service, "analyzed", "expired-analysis");
    const stored = await repository.read("expired-analysis");
    assert.ok(stored);
    await repository.replace({ ...stored, analysisExpiresAt: "2020-01-01T00:00:00.000Z" });

    await assert.rejects(service.confirm("expired-analysis", {
      action: "create_bug", requestId: "expired-confirm", analysisRevision: 1, token: "token",
    }), LogSubmissionExpiredError);
    assert.equal((await service.read("expired-analysis"))?.decisionStatus, "expired");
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
      token: input.token, assignedTo: "tester", prompt: oneClickPrompt,
      attachments: [attachment("log", "phone.log", input.content),
        attachment("screen_recording", "recording.mp4", "video"),
        attachment("screenshot", "screen.png", "image", "image/png")] }), LogSubmissionConflict);
    await service.close();
  });

  it("rejects direct ZenTao fields that are not part of analysis submissions", async () => {
    const service = new ZentaoBugSubmissionService();
    for (const [field, value] of [["type", "codeerror"], ["project", 2], ["execution", 3], ["story", 4]] as const) {
      await assert.rejects(service.submit({ ...input, [field]: value }), { field: `body.${field}` });
    }
    await service.close();
  });

  it("keeps manual review and AI one-click fields separate while allowing partial evidence", async () => {
    const service = new ZentaoBugSubmissionService();
    const manual = await service.submit(input);
    assert.equal(manual.submissionSource, "manual_review");
    const oneClick = { submissionId: "one-click-invalid", submissionSource: "ai_one_click", token: "token",
      assignedTo: "tester",
      attachments: [attachment("log", "phone.log", "log"),
        attachment("screen_recording", "recording.mp4", "video"),
        attachment("screenshot", "screen.png", "image", "image/png")] };
    await assert.rejects(service.submit(oneClick), { field: "prompt" });
    await assert.rejects(service.submit({ ...oneClick, productID: 1, prompt: oneClickPrompt }), { field: "productID" });
    await service.close();
  });

  it("resolves a direct manual submission product from its prompt before creating the BUG", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    let resolvedPrompt = "";
    let analyzedPrompt = "";
    let createdProduct = 0;
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct(prompt) { resolvedPrompt = prompt; return { id: 18, name: "NEEWER Home" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { return { created: true, bugId: 1 }; },
      async createBugWithFiles(bug, files) {
        createdProduct = bug.productID;
        return { created: true, bugId: 4591,
          attachments: files.map(file => ({ attached: true as const, fileName: file.fileName })) };
      },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(repository, { analyze(_content, _fileName, context) {
      analyzedPrompt = context.prompt?.content ?? "";
      return analysis;
    } }, client);
    const attachments = [attachment("log", "manual.log", "failed"),
      attachment("screen_recording", "manual.mp4", "video", "video/mp4"),
      attachment("screenshot", "manual.png", "image", "image/png")];

    await assert.rejects(service.submit({ submissionId: "manual-direct-mismatch", submissionSource: "manual_review",
      token: "token", assignedTo: "tester", productID: 19, prompt: "目标应用是 NEEWER Home", attachments }),
    { field: "productID" });
    const accepted = await service.submit({ submissionId: "manual-direct", submissionSource: "manual_review",
      token: "token", assignedTo: "tester", productID: 18, prompt: "目标应用是 NEEWER Home", attachments });
    const completed = await until(service, "analyzed", "manual-direct");

    assert.equal(resolvedPrompt, "目标应用是 NEEWER Home");
    assert.equal(analyzedPrompt, resolvedPrompt);
    assert.deepEqual(accepted.product, { id: 18, name: "NEEWER Home" });
    assert.equal(createdProduct, 0);
    const confirmed = await service.confirm("manual-direct", {
      action: "create_bug", requestId: "confirm-manual-direct", analysisRevision: completed.analysisRevision, token: "token",
    });
    assert.equal(createdProduct, 18);
    assert.equal(confirmed?.outcome?.action, "create_bug");
    await service.close();
  });

  it("analyzes every log attachment but only stores recording metadata in the public result", async () => {
    let analyzedContent = "";
    let analyzedFileName = "";
    let analyzedPrompt = "";
    let analyzedReferenceImages: Parameters<LogAnalyzer["analyze"]>[2]["referenceImages"];
    let uploadedFiles: string[] = [];
    let resolvedToken = "";
    const analyzer: LogAnalyzer = { analyze(content, fileName, context) {
      analyzedContent = content;
      analyzedFileName = fileName;
      analyzedPrompt = context.prompt?.content ?? "";
      analyzedReferenceImages = context.referenceImages;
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
      uploadedFiles = files.map(file => file.fileName);
      return { created: true as const, bugId: 4589,
        attachments: files.map(file => ({ attached: true as const, fileName: file.fileName })) };
    } };
    const service = new ZentaoBugSubmissionService(repository, analyzer, resolver);
    const attachments = [
      attachment("log", "before.log", "first log"),
      attachment("screen_recording", "recording.mp4", "binary-video", "video/mp4"),
      attachment("screenshot", "screen.png", "defect-image", "image/png", "defect_screenshot"),
      attachment("screenshot", "expected.png", "expected-image", "image/png", "expected_screenshot"),
      attachment("screenshot", "reference.png", "reference-image", "image/png", "reference_image"),
      attachment("log", "after.log", "second log"),
    ];

    const accepted = await service.submit({ submissionId: "multi-001", submissionSource: "ai_one_click", token: "token",
      assignedTo: "tester",
      prompt: oneClickPrompt, attachments });
    const completed = await until(service, "analyzed", "multi-001");
    assert.equal(accepted.attachments.length, 6);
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
    assert.deepEqual(analyzedReferenceImages?.map(image => image.fileName), ["reference.png"]);
    assert.equal(Buffer.from(analyzedReferenceImages?.[0]?.contentBase64 ?? "", "base64").toString("utf8"), "reference-image");
    assert.deepEqual(uploadedFiles, []);
    assert.equal(completed.attachments[1]?.category, "screen_recording");
    assert.equal((await repository.read("multi-001"))?.attachments.length, 6);
    assert.equal((await repository.read("multi-001"))?.prompt?.content, oneClickPrompt);
    assert.equal((await repository.read("multi-001"))?.source.productID, 19);
    const confirmed = await service.confirm("multi-001", {
      action: "create_bug", requestId: "confirm-multi", analysisRevision: completed.analysisRevision, token: "token",
    });
    assert.equal(confirmed?.outcome?.action, "create_bug");
    assert.deepEqual(uploadedFiles, ["before.log", "recording.mp4", "screen.png", "expected.png", "after.log"]);
    await service.close();
  });

  it("uses the previous AI result and new prompt for a direct manual BUG submission", async () => {
    const repository = new InMemoryLogSubmissionRepository();
    const firstAnalysis: LogAnalysisDraft = { ...analysis, pri: 3, title: "【待确认】连接失败",
      steps: ["打开设备页", "点击连接"], applicationAttribution: { observedPids: [101], probability: 0.65,
        reason: "缺少目标应用直接故障证据", evidence: [], competingCauses: ["设备连接状态异常"] },
      routing: { action: "notify_dingtalk", threshold: 0.9, reason: "指定应用归因概率低于 90%" } };
    const manualAnalysis: LogAnalysisDraft = { ...analysis, pri: 1, title: "【连接】设备连接后立即断开",
      steps: ["打开设备页", "选择目标设备", "点击连接"], actualResult: "设备连接后立即断开",
      expectedResult: "设备保持连接", routing: { action: "create_bug", threshold: 0.9,
        reason: "人工筛选提交，跳过应用归因率检查并直接提单。" } };
    const contexts: Parameters<LogAnalyzer["analyze"]>[2][] = [];
    const analyzer: LogAnalyzer = { analyze(_content, _fileName, context) {
      contexts.push(context);
      return context.submissionSource === "ai_one_click" ? firstAnalysis : manualAnalysis;
    } };
    let productLookups = 0;
    let createdBug: { pri?: number; productID?: number } | undefined;
    let createdFiles: string[] = [];
    const client: ZentaoBugsClient = {
      bugViewUrl(id) { return `https://zentao.example/bug-view-${id}.html`; },
      async resolveCurrentUser() { return { account: "tester", name: "测试员" }; },
      async resolveProduct() { productLookups++; return { id: 19, name: "Studio" }; },
      async resolveAssignee() { return undefined; },
      async createBug() { return { created: true, bugId: 1 }; },
      async createBugWithFiles(bug, files) {
        createdBug = bug;
        createdFiles = files.map(file => file.fileName);
        return { created: true, bugId: 4590,
          attachments: files.map(file => ({ attached: true as const, fileName: file.fileName })) };
      },
      async attachFiles() { return []; },
    };
    const service = new ZentaoBugSubmissionService(repository, analyzer, client);
    const firstId = "ai-first-001";
    await service.submit({ submissionId: firstId, submissionSource: "ai_one_click", token: "token", assignedTo: "tester",
      prompt: oneClickPrompt, attachments: [attachment("log", "first.log", "connection failed"),
        attachment("screen_recording", "first.mp4", "video"),
        attachment("screenshot", "first.png", "image", "image/png")] });
    const first = await until(service, "analyzed", firstId);
    assert.equal(first.outcome, undefined);
    assert.equal(first.decisionStatus, "awaiting_confirmation");

    const manualId = "manual-second-001";
    const manualAttachments = [attachment("log", "confirmed.log", "device disconnected"),
      attachment("screen_recording", "confirmed.mp4", "video", "video/mp4"),
      attachment("screenshot", "confirmed.png", "image", "image/png", "defect_screenshot"),
      attachment("screenshot", "manual-reference.png", "reference", "image/png", "reference_image")];
    await assert.rejects(service.submit({ submissionId: "manual-wrong-product", previousSubmissionId: firstId,
      submissionSource: "manual_review", token: "token", assignedTo: "tester", productID: 20, prompt: "补充说明",
      attachments: manualAttachments }), { field: "productID" });
    const manual = await service.submit({ submissionId: manualId, previousSubmissionId: firstId,
      submissionSource: "manual_review", token: "token", assignedTo: "tester", productID: 19,
      prompt: "进入设备页，选择设备后点击连接，设备立即断开。", attachments: manualAttachments });
    const completed = await until(service, "analyzed", manualId);

    assert.equal(manual.previousSubmissionId, firstId);
    assert.deepEqual(manual.product, { id: 19, name: "Studio" });
    assert.equal(contexts[1]?.prompt?.content, "进入设备页，选择设备后点击连接，设备立即断开。");
    assert.equal(contexts[1]?.previousAnalysis?.title, "【待确认】连接失败");
    assert.equal(contexts[1]?.previousAnalysis?.applicationProbability, 0.65);
    assert.equal(contexts[1]?.referenceImages?.length, 1);
    assert.equal(contexts[1]?.referenceImages?.[0]?.fileName, "manual-reference.png");
    assert.equal(productLookups, 1);
    assert.equal(createdBug, undefined);
    assert.deepEqual(createdFiles, []);
    const confirmed = await service.confirm(manualId, {
      action: "create_bug", requestId: "confirm-manual-follow-up", analysisRevision: completed.analysisRevision, token: "token",
    });
    const createdBugValue = createdBug as { productID?: number; pri?: number } | undefined;
    assert.ok(createdBugValue);
    assert.equal(createdBugValue.productID, 19);
    assert.equal(createdBugValue.pri, 1);
    assert.deepEqual(createdFiles, ["confirmed.log", "confirmed.mp4", "confirmed.png"]);
    assert.equal(confirmed?.outcome?.action, "create_bug");
    assert.equal(completed.analysis?.steps[1], "选择目标设备");
    await service.close();
  });

  it("accepts any optional attachment category and validates file names and roles", async () => {
    const service = new ZentaoBugSubmissionService();
    const recordingOnly = await service.submit({ submissionId: "recording-only", submissionSource: "manual_review",
      token: "token", assignedTo: "tester", productID: 1,
      attachments: [attachment("screen_recording", "recording.mp4", "video")] });
    assert.equal(recordingOnly.attachments[0]?.category, "screen_recording");
    await assert.rejects(service.submit({ submissionSource: "manual_review", token: "token", assignedTo: "tester",
      productID: 1, attachments: [
      attachment("log", "same.log", "one"), attachment("other", "SAME.LOG", "two"),
    ] }), { field: "attachments.fileName" });
    await assert.rejects(service.submit({ submissionSource: "manual_review", token: "token", assignedTo: "tester",
      productID: 1, attachments: [attachment("log", "phone.log", "one", "text/plain", "other")] }),
    { field: "attachments.role" });
    const roleAttachments = [
      attachment("log", "phone.log", "one", "text/plain", "source_log"),
      attachment("screen_recording", "recording.mp4", "video", "video/mp4", "defect_recording"),
      attachment("screenshot", "defect.png", "actual", "image/png", "defect_screenshot"),
      attachment("screenshot", "expected.png", "expected", "image/png", "expected_screenshot"),
      attachment("screenshot", "reference.png", "reference", "image/png", "reference_image"),
      attachment("other", "notes.txt", "notes", "text/plain", "other"),
    ];
    const accepted = await service.submit({ submissionId: "attachment-roles", submissionSource: "manual_review",
      token: "token", assignedTo: "tester", productID: 1,
      attachments: roleAttachments });
    assert.deepEqual(accepted.attachments.map(file => file.role), ["source_log", "defect_recording", "defect_screenshot",
      "expected_screenshot", "reference_image", "other"]);
    await assert.rejects(service.submit({ submissionId: "attachment-roles", submissionSource: "manual_review",
      token: "token", assignedTo: "tester", productID: 1,
      attachments: roleAttachments.map(file => file.fileName === "defect.png"
        ? { ...file, role: "expected_screenshot" as const } : file) }), LogSubmissionConflict);
    await service.close();
  });
});

describe("DingTalk log routing webhook", () => {
  it("sends the fixed horizon event contract without exposing the connector URL", async () => {
    let requestedUrl = "";
    let requestedInit: RequestInit | undefined;
    const notifier = new DingTalkLogSubmissionNotifier("https://connector.dingtalk.com/webhook/flow/test-flow", 1_000,
      async (url, init) => {
        requestedUrl = String(url);
        requestedInit = init;
        return Response.json({ success: true });
      });

    const receipt = await notifier.notify({ title: "【待确认】未发现明确异常",
      reason: "指定应用NEEWER Home在日志/截图/录屏中无法分析出有效缺陷，请补充说明",
      userId: "ding-user-123" });
    const payload = JSON.parse(String(requestedInit?.body)) as Record<string, unknown>;

    assert.equal(requestedUrl, "https://connector.dingtalk.com/webhook/flow/test-flow");
    assert.equal(requestedInit?.method, "POST");
    assert.equal(new Headers(requestedInit?.headers).get("content-type"), "application/json");
    assert.deepEqual({ ...payload, occurredAt: "<timestamp>" }, {
      eventId: "platform",
      occurredAt: "<timestamp>",
      schemaVersion: 1,
      level: "warning",
      eventType: "zentao_bug_not_created",
      source: "platform",
      title: "【待确认】未发现明确异常",
      userId: "ding-user-123",
      content: "1、指定应用NEEWER Home在日志/截图/录屏中无法分析出有效缺陷，请补充说明",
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

    await assert.rejects(notifier.notify({ title: "title", reason: "reason",
      userId: "ding-user-123" }),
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
  it("removes generated headings and project prefixes without changing labels or in-sentence names", async () => {
    const draft = {
      title: "【AS100C-2】Neewer Studio CCT模式默认值错误", pri: 3, severity: 3, summary: "默认值错误",
      steps: ["[操作步骤]", "操作步骤：1. 进入控制页", "2. 【操作步骤】点击保存"],
      actualResult: "1. 实际结果：默认值错误\n[实际结果] 2. 点击保存后页面无响应",
      expectedResult: "【期望结果】\n预期结果：保存成功", suspectedCause: "待确认", assignedTo: "",
      confidence: 0.9, evidenceLineNumbers: [1], applicationProbability: 0.95,
      applicationAttributionReason: "页面异常", attributionEvidenceLineNumbers: [1], competingCauses: [], warnings: [],
    };
    const analyzer = new AiLogAnalyzer(async () => ({
      id: "analysis", model: "test", apiStyle: "responses", text: JSON.stringify(draft),
    }));
    const prompt = { content: "缺陷标题前缀：【AS100C-2】", targetApplication: "NEEWER Studio",
      openedBuild: ["trunk"] as ["trunk"], sha256: "hash" };
    for (const submissionSource of ["manual_review", "ai_one_click"] as const) {
      const result = await analyzer.analyze("error", "phone.log", { submissionSource, prompt });
      assert.equal(result.title, "【AS100C-2】CCT模式默认值错误");
      assert.deepEqual(result.steps, ["进入控制页", "点击保存"]);
      assert.equal(result.actualResult, "1. 默认值错误\n2. 点击保存后页面无响应");
      assert.equal(result.expectedResult, "保存成功");
    }
    const analyze = () => analyzer.analyze("error", "phone.log", { submissionSource: "manual_review", projectName: "ERPQ7", prompt });
    draft.title = "ERPQ7：导出失败";
    draft.expectedResult = "需要人工补充预期结果。";
    const result = await analyze();
    assert.equal(result.title, "导出失败");
    assert.equal(result.expectedResult, "需要人工补充。");
    draft.title = "【ERPQ7】【导出】点击 NEEWER Studio 链接无响应";
    draft.actualResult = "1. 实际结果截图无法上传";
    draft.expectedResult = "预期结果列表正常加载";
    const preserved = await analyze();
    assert.equal(preserved.title, draft.title);
    assert.equal(preserved.actualResult, draft.actualResult);
    assert.equal(preserved.expectedResult, draft.expectedResult);
    draft.actualResult = "1. 实际结果：";
    await assert.rejects(analyze(), { field: "actualResult" });
  });

  it("uses the one-click prompt as bounded context without changing the fixed output contract", async () => {
    const requests: AiTextRequest[] = [];
    const analyzer = new AiLogAnalyzer(async request => {
      requests.push(request);
      return { id: "analysis", model: "test", apiStyle: "responses", text: JSON.stringify({
        title: "【连接】设备详情页面点击连接后设备立即断开且无法自动恢复需要重新进入页面才能继续使用".padEnd(80, "异"),
        pri: 2, severity: 1, summary: "应用连接失败", steps: ["1. 打开设备详情页", "步骤2：点击连接"],
        actualResult: "步骤2：设备立即断开",
        expectedResult: "连接成功", suspectedCause: "连接异常", confidence: 0.9, evidenceLineNumbers: ["L1"],
        assignedTo: "陈仕奇",
        applicationProbability: 0.95, applicationAttributionReason: "目标应用直接抛出异常",
        attributionEvidenceLineNumbers: ["L1"], competingCauses: [], warnings: [],
      }) };
    });
    const prompt = { content: oneClickPrompt, targetApplication: "Studio",
      openedBuild: ["trunk"] as ["trunk"], sha256: "prompt-hash" };
    const log = "11-02 10:00:00.000 100 100 E com.neewer.app: FATAL EXCEPTION";

    const referenceImage = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    const analyzed = await analyzer.analyze(log, "phone.log", { submissionSource: "ai_one_click", prompt,
      referenceImages: [{ fileName: "ui-reference.png", mediaType: "image/png", contentBase64: referenceImage }] });
    const manual = await analyzer.analyze(log, "phone.log", { submissionSource: "manual_review",
      assignedTo: "陈仕奇",
      prompt: { ...prompt, content: "进入设备页后点击连接，设备立即断开。" },
      referenceImages: [{ fileName: "manual-reference.png", mediaType: "image/png", contentBase64: referenceImage }],
      previousAnalysis: { title: "连接失败", pri: 3, summary: "应用连接失败", steps: ["点击连接"],
        actualResult: "连接失败", expectedResult: "连接成功", suspectedCause: "连接异常",
        assignedTo: "陈仕奇", applicationProbability: 0.65, applicationAttributionReason: "直接证据不足",
        competingCauses: [], warnings: [] } });

    assert.equal(analyzed.routing.action, "create_bug");
    assert.equal(analyzed.pri, 3);
    assert.equal(analyzed.severity, 3);
    assert.equal(manual.pri, 3);
    assert.equal(manual.severity, 3);
    assert.equal(analyzed.assignedTo, "陈仕奇");
    assert.equal(Array.from(analyzed.title).length, 80);
    assert.deepEqual(analyzed.steps, ["打开设备详情页", "点击连接"]);
    assert.equal(analyzed.actualResult, "2. 设备立即断开");
    assert.doesNotMatch(analyzed.warnings.join("\n"), /标题超过80个字符/);
    assert.match(requests[0]!.input, /提单提示词/);
    assert.match(requests[0]!.input, /com\.neewer\.app/);
    assert.match(requests[0]!.input, /ui-reference\.png（reference_image/);
    assert.deepEqual(requests[0]!.images, [{ mediaType: "image/png", contentBase64: referenceImage }]);
    assert.match(requests[0]!.instructions ?? "", /# 移动端缺陷日志智能分析器/);
    assert.match(requests[0]!.instructions ?? "", /defect_screenshot 和 expected_screenshot 不会提供给模型/);
    assert.match(requests[0]!.instructions ?? "", /禁止填写字符串 `"L3"`/);
    assert.match(requests[0]!.instructions ?? "", /必须严格包含以下16个字段/);
    assert.match(requests[0]!.instructions ?? "", /当前提示词未明确指定唯一优先级时，pri 必须输出 3/);
    assert.match(requests[0]!.instructions ?? "", /severity 必须输出 3/);
    assert.match(requests[0]!.instructions ?? "", /所有平台的开发人员配置为同一姓名时，必须填写该姓名/);
    assert.match(requests[0]!.instructions ?? "", /Activity START\/Displayed/);
    assert.match(requests[0]!.instructions ?? "", /点击拍摄按钮/);
    assert.match(requests[0]!.instructions ?? "", /实际结果、缺陷描述和参考图片用途说明提取明确动作/);
    assert.match(requests[0]!.instructions ?? "", /技术名称或编造具体按钮/);
    assert.match(requests[0]!.instructions ?? "", /当前页面或执行操作\+缺陷描述/);
    assert.match(requests[0]!.instructions ?? "", /禁止添加 `1\.`/);
    assert.match(requests[0]!.instructions ?? "", /steps、actualResult 和 expectedResult 只输出字段内容/);
    assert.match(requests[0]!.instructions ?? "", /`N\. 异常表现`/);
    assert.match(requests[0]!.instructions ?? "", /不要添加“步骤”二字/);
    assert.doesNotMatch(requests[1]!.input, /提单提示词/);
    assert.doesNotMatch(requests[1]!.instructions ?? "", /# 移动端缺陷日志智能分析器/);
    assert.match(requests[1]!.input, /本次人工补充提示词/);
    assert.match(requests[1]!.input, /请求指定的禅道指派人：陈仕奇/);
    assert.match(requests[1]!.input, /上一轮 AI 分析结果/);
    assert.deepEqual(requests[1]!.images, [{ mediaType: "image/png", contentBase64: referenceImage }]);
    assert.match(requests[1]!.input, /manual-reference\.png（reference_image/);
    assert.match(requests[1]!.input, /必须结合本次人工补充提示词分析/);
    assert.match(requests[1]!.instructions ?? "", /操作步骤必须优先从本次补充提示词中的实际结果和缺陷描述提取/);
    assert.match(requests[1]!.instructions ?? "", /实际结果和缺陷描述提取/);
    assert.match(requests[1]!.instructions ?? "", /站在普通用户视角/);
    assert.match(requests[1]!.instructions ?? "", /不得原样输出/);
    assert.match(requests[1]!.instructions ?? "", /人工提单只解析 reference_image/);
    assert.match(requests[1]!.instructions ?? "", /不会提供 defect_screenshot 或 expected_screenshot/);
    assert.match(requests[1]!.instructions ?? "", /整体不超过80个字符/);
    assert.match(requests[1]!.instructions ?? "", /actualResult 必须使用“N\. 异常现象”/);
    assert.match(requests[1]!.instructions ?? "", /不得包含“操作步骤”“实际结果”“预期结果”“期望结果”/);
  });

  it("logs bounded and redacted model diagnostics when AI output is invalid", async () => {
    const diagnostics: import("../../src/zentao-bugs-events/ai-log-analysis.js").AiLogAnalysisDiagnostic[] = [];
    const invalidOutput = `not-json token=private-token ${"x".repeat(2_000)} password=another-secret`;
    const analyzer = new AiLogAnalyzer(async () => ({
      id: "response-1", model: "test-model", apiStyle: "responses", text: invalidOutput,
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    }), 30_000, 2_048, diagnostic => diagnostics.push(diagnostic));

    await assert.rejects(analyzer.analyze("log", "phone.log", {
      submissionId: "manual-invalid-json", submissionSource: "manual_review",
    }), (error: unknown) => error instanceof InvalidAiLogAnalysis && error.reason === "invalid_json");

    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0]?.submissionId, "manual-invalid-json");
    assert.equal(diagnostics[0]?.submissionSource, "manual_review");
    assert.equal(diagnostics[0]?.reason, "invalid_json");
    assert.equal(diagnostics[0]?.model, "test-model");
    assert.equal(diagnostics[0]?.outputTruncated, true);
    assert.match(diagnostics[0]?.outputPreview ?? "", /token=\[REDACTED\]/);
    assert.match(diagnostics[0]?.outputPreview ?? "", /password=\[REDACTED\]/);
    assert.doesNotMatch(diagnostics[0]?.outputPreview ?? "", /private-token|another-secret/);
    assert.equal(diagnostics[0]?.outputSha256.length, 64);
  });

  it("defaults missing attribution evidence only for manual review", async () => {
    const analyzer = new AiLogAnalyzer(async () => ({
      id: "missing-attribution-evidence", model: "test", apiStyle: "responses", text: JSON.stringify({
        title: "【测试】设置页面显示异常", pri: 3, severity: 3, summary: "设置页面显示异常",
        steps: ["进入设置页面"], actualResult: "1. 页面显示异常", expectedResult: "页面正常显示",
        suspectedCause: "需要进一步确认", assignedTo: "测试员", confidence: 0.5,
        evidenceLineNumbers: [], applicationProbability: 0.1,
        applicationAttributionReason: "没有指定应用直接故障证据", competingCauses: [], warnings: [],
      }),
    }));

    const manual = await analyzer.analyze("ordinary log", "phone.log", { submissionSource: "manual_review" });

    assert.deepEqual(manual.applicationAttribution.evidence, []);
    assert.equal(manual.routing.action, "create_bug");
    assert.match(manual.warnings.join("\n"), /人工提单已按空数组处理/);
    await assert.rejects(analyzer.analyze("ordinary log", "phone.log", { submissionSource: "ai_one_click" }),
      (error: unknown) => error instanceof InvalidAiLogAnalysis
        && error.field === "attributionEvidenceLineNumbers");
  });

  it("uses only an explicit prompt priority and always fixes severity at three", async () => {
    const analyzer = new AiLogAnalyzer(async () => ({
      id: "priority-policy", model: "test", apiStyle: "responses", text: JSON.stringify({
        title: "连接失败", pri: 4, severity: 1, summary: "连接失败", steps: ["点击连接"],
        actualResult: "1. 连接失败", expectedResult: "连接成功", suspectedCause: "需要确认",
        assignedTo: "测试员", confidence: 0.8, evidenceLineNumbers: [1], applicationProbability: 0.95,
        applicationAttributionReason: "应用返回失败", attributionEvidenceLineNumbers: [1],
        competingCauses: [], warnings: [],
      }),
    }));
    const basePrompt = { targetApplication: "Studio", openedBuild: ["trunk"] as ["trunk"], sha256: "hash" };
    const log = "11-02 10:00:00.000 E com.neewer.app: connection failed";

    const explicit = await analyzer.analyze(log, "phone.log", { submissionSource: "ai_one_click",
      prompt: { ...basePrompt, content: "目标应用 Studio，优先级设为 P1。" } });
    const missing = await analyzer.analyze(log, "phone.log", { submissionSource: "ai_one_click",
      prompt: { ...basePrompt, content: "目标应用 Studio，连接失败。" } });
    const productNameOnly = await analyzer.analyze(log, "phone.log", { submissionSource: "ai_one_click",
      prompt: { ...basePrompt, content: "P1产品首页无法刷新。" } });
    const ambiguous = await analyzer.analyze(log, "phone.log", { submissionSource: "manual_review",
      prompt: { ...basePrompt, content: "优先级可能是 P1 或 P2，请分析。" } });

    assert.deepEqual([explicit.pri, missing.pri, productNameOnly.pri, ambiguous.pri], [1, 3, 3, 3]);
    assert.deepEqual([explicit.severity, missing.severity, productNameOnly.severity, ambiguous.severity], [3, 3, 3, 3]);
  });

  it("reconstructs concrete page operations when the model returns the generic missing-step placeholder", async () => {
    const analyzer = new AiLogAnalyzer(async () => ({
      id: "analysis", model: "test", apiStyle: "responses", text: JSON.stringify({
        title: "设置页异常", pri: 3, severity: 3, summary: "进入设置页后发生异常", steps: ["日志未记录可复现动作"],
        actualResult: "设置页未正常响应", expectedResult: "设置页正常显示", suspectedCause: "需要进一步确认",
        assignedTo: "", confidence: 0.7, evidenceLineNumbers: [], applicationProbability: 0.5,
        applicationAttributionReason: "缺少直接故障证据", attributionEvidenceLineNumbers: [],
        competingCauses: [], warnings: [],
      }),
    }));
    const log = [
      "11-03 13:49:51.700 1836 3930 I CameraView: onClick: btn_capture",
      "11-03 13:49:52.903 1836 3930 I ActivityTaskManager: START u0 {cmp=com.neewer.neewerapp/com.neewer.mine.MineSettingActivity}",
      "11-03 13:49:53.038 1836 1903 I ActivityTaskManager: Displayed com.neewer.neewerapp/com.neewer.mine.MineSettingActivity: +148ms",
    ].join("\n");

    const analyzed = await analyzer.analyze(log, "phone.log", { submissionSource: "manual_review" });

    assert.deepEqual(analyzed.steps, ["点击拍摄按钮", "进入设置页面"]);
    assert.equal(analyzed.actualResult, "2. 设置页未正常响应");
    assert.equal(analyzed.applicationAttribution.probability, 0.5);
    assert.equal(analyzed.routing.action, "create_bug");
    assert.match(analyzed.routing.reason, /人工筛选提交/);
    assert.equal(analyzed.evidence[0]?.line, 1);
    assert.match(analyzed.warnings.join("\n"), /已根据页面流转和交互日志补全/);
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
    const explicit = await submissionBugRequest({ ...record, source: { ...record.source, assignedTo: "张三" } },
      "request-token", { async resolveAssignee(name) { return name === "张三" ? { account: "zhangsan", name } : undefined; } });
    assert.equal(explicit.assignedTo, "zhangsan");
    assert.equal(request.productID, 26);
    const steps = String(request.steps);
    assert.match(steps, /\[操作步骤\]/);
    assert.match(steps, /\[实际结果\]/);
    assert.match(steps, /\[期望结果\]/);
    assert.doesNotMatch(steps, /\[分析摘要\]|\[疑似原因\]/);
    assert.equal(steps.match(/<p><br \/><\/p>/g)?.length, 2);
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

    await client.createBug({ ...bug, os: "ios" }, "first-caller-token");
    assert.equal(JSON.parse(requests[0]!.body).os, "ios");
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
      ] });
    assert.equal(client.bugViewUrl(4578), "http://192.168.2.246/zentao/bug-view-4578.html");
    assert.deepEqual(requests.map(item => item.url), [
      "http://192.168.2.246/zentao/bug-create-1--.json",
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
  });

  it("keeps defect and expected screenshots in rich text and never uploads AI reference images", async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const attachments = [
      attachment("log", "phone.log", "log content", "text/plain", "source_log"),
      attachment("screenshot", "defect.png", "defect image", "image/png", "defect_screenshot"),
      attachment("screenshot", "expected.png", "expected image", "image/png", "expected_screenshot"),
      attachment("screenshot", "reference.png", "reference image", "image/png", "reference_image"),
    ];
    const request: typeof fetch = async (url, init) => {
      const requestUrl = String(url);
      requests.push({ url: requestUrl, init });
      if (requestUrl.endsWith("bug-create-1--.json")) {
        return new Response(JSON.stringify({ result: "success", id: 4582, files: {
          8900: { id: 8900, title: "phone.log" },
        } }), { status: 200 });
      }
      if (requestUrl.includes("file-ajaxUpload-")) {
        const file = (init?.body as FormData).get("imgFile") as File;
        return new Response(JSON.stringify({ status: "success", id: file.name === "defect.png" ? 8901 : 8902 }),
          { status: 200 });
      }
      return new Response(JSON.stringify({ status: "success",
        steps: '<p>Original steps</p><img src="/zentao/file-read-8901.png" />'
          + '<img src="/zentao/file-read-8902.png" />' }), { status: 200 });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);
    const sectionedBug = { ...bug, os: "windows" as const, steps: [
      "<p><strong>[操作步骤]</strong></p><ol><li>打开页面</li></ol>",
      "<p><strong>[实际结果]</strong></p><p>页面显示异常</p>",
      "<p><strong>[期望结果]</strong></p><p>页面正常显示</p>",
    ].join("<p><br /></p>") };

    assert.deepEqual(await client.createBugWithFiles(sectionedBug, attachments, "attachment-token"), {
      created: true,
      bugId: 4582,
      attachments: [
        { attached: true, fileName: "phone.log", fileId: 8900, role: "source_log" },
      ],
      richText: { embedded: true, screenshotFileIds: [8901, 8902] },
    });
    const createForm = requests[0]!.init?.body as FormData;
    assert.deepEqual(createForm.getAll("files[]").map(file => (file as File).name), ["phone.log"]);
    assert.equal(requests.filter(item => item.url.includes("file-ajaxUpload-")).length, 2);
    assert.ok(requests.filter(item => item.url.includes("file-ajaxUpload-")).every(item =>
      /-bug-4582-editor-imgFile-true\.json$/.test(item.url)));
    assert.equal((requests[0]!.init?.body as FormData).get("os"), "windows");
    assert.equal((requests[3]!.init?.body as FormData).get("os"), "windows");
    const updateSteps = String((requests[3]!.init?.body as FormData).get("steps"));
    const actualResult = updateSteps.indexOf("页面显示异常");
    const defectScreenshot = updateSteps.indexOf("file-read-8901.png");
    const expectedResultHeading = updateSteps.indexOf("[期望结果]");
    const expectedResult = updateSteps.indexOf("页面正常显示");
    const expectedScreenshot = updateSteps.indexOf("file-read-8902.png");
    assert.ok(actualResult < defectScreenshot && defectScreenshot < expectedResultHeading);
    assert.ok(expectedResultHeading < expectedResult && expectedResult < expectedScreenshot);
    assert.doesNotMatch(updateSteps, /\[相关截图\]|file-read-8903\.png/);
  });

  it("keeps the created BUG result when screenshot rich-text embedding fails", async () => {
    let call = 0;
    const request: typeof fetch = async () => {
      call++;
      if (call === 1) return new Response(JSON.stringify({ result: "success", id: 4580 }), { status: 200 });
      if (call === 2) return new Response(JSON.stringify({ status: "success", id: 8890 }), { status: 200 });
      return new Response(JSON.stringify({ status: "fail" }), { status: 500 });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBugWithFiles(bug,
      [attachment("screenshot", "screen.png", "image content", "image/png", "defect_screenshot")], "attachment-token"), {
      created: true,
      bugId: 4580,
      attachments: [],
      richText: { embedded: false, screenshotFileIds: [8890],
        warning: "BUG 已创建，截图已上传，但富文本正文回写失败，请在禅道中手动补充截图。" },
    });
    assert.equal(call, 3);
  });

  it("returns the created BUG and a warning when editor screenshot upload fails", async () => {
    const requests: Array<{ url: string; headers: Headers }> = [];
    const request: typeof fetch = async (url, init) => {
      const requestUrl = String(url);
      requests.push({ url: requestUrl, headers: new Headers(init?.headers) });
      if (requestUrl.endsWith("bug-create-1--.json")) {
        return new Response(JSON.stringify({ result: "success", id: 4638,
          files: { 8993: { id: 8993, title: "phone.log" } } }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: "fail" }), { status: 500 });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBugWithFiles(bug, [
      attachment("log", "phone.log", "log content", "text/plain", "source_log"),
      attachment("screenshot", "defect.png", "image content", "image/png", "defect_screenshot"),
    ], "attachment-token"), {
      created: true,
      bugId: 4638,
      attachments: [{ attached: true, fileName: "phone.log", fileId: 8993, role: "source_log" }],
      richText: { embedded: false, screenshotFileIds: [],
        warning: "BUG 已创建，但截图上传失败，请在禅道中手动补充截图。" },
    });
    assert.equal(requests.length, 2);
    assert.match(requests[1]!.url, /file-ajaxUpload-.*-bug-4638-editor-imgFile-true\.json$/);
    assert.equal(requests[1]!.headers.get("referer"), "http://192.168.2.246/zentao/bug-edit-4638.html");
    assert.equal(requests[1]!.headers.get("x-requested-with"), "XMLHttpRequest");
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
