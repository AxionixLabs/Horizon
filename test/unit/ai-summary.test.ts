import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiSummaryGenerator, formatAiSummary, type AiSummary, type SummaryPlan } from "../../src/ai/summary.js";
import { AiError } from "../../src/ai/errors.js";
import { loadAiConfig } from "../../src/ai/config.js";
import { summarizeQaDigest } from "../../src/reporting/insights.js";
import { summarizeWebTasks } from "../../src/task-sync/insights.js";
import { formatQaDigest } from "../../src/reporting/digest.js";
import { formatWebTasks } from "../../src/task-sync/tasks.js";
import { qaDigest, summaryConfig, summaryGenerator, summaryResult } from "../helpers/ai-summary-fixture.js";
import { task } from "../helpers/web-task-fixture.js";

const signal = () => new AbortController().signal;
const plan: SummaryPlan = { kind: "qaDigest", refs: ["product:23"], facts: { active: 3 }, maxItems: 3, instructions: "简要分析" };

describe("AI notification summaries", () => {
  it("keeps generation opt-in per business and validates all flags", async () => {
    for (const config of [undefined, loadAiConfig({}), { ...summaryConfig, enabled: false },
      { ...summaryConfig, summaries: { ...summaryConfig.summaries, qaDigest: false } }]) {
      const generator = new AiSummaryGenerator(config, async () => assert.fail("must not generate"));
      assert.equal(await generator.summarize(plan, signal()), undefined);
    }
    const generator = summaryGenerator(async () => assert.fail("no evidence"));
    assert.equal(await generator.summarize({ ...plan, refs: [] }, signal()), undefined);
    const configured = loadAiConfig({ AI_QA_DIGEST_ENABLED: "true", AI_WEB_TASKS_ENABLED: "true", AI_SUMMARY_TIMEOUT_MS: "500" });
    assert.deepEqual(configured.summaries, { qaDigest: true, webTasks: true, pipelineFailure: false, timeoutMs: 500 });
    for (const env of [{ AI_QA_DIGEST_ENABLED: "yes" }, { AI_WEB_TASKS_ENABLED: "1" }, { AI_SUMMARY_TIMEOUT_MS: "30001" }]) {
      assert.throws(() => loadAiConfig(env), /AI_/);
    }
  });

  it("keeps QA statistics and scope intact while sending only necessary facts", async () => {
    const source = qaDigest();
    const original = structuredClone(source);
    const digest = await summarizeQaDigest(source, summaryGenerator(async input => {
      assert.equal(input.maxOutputTokens, 768);
      assert.doesNotMatch(input.input, /private-owner|zentao.test|test-private-key/);
      assert.match(input.instructions!, /不能描述趋势/);
      assert.match(input.instructions!, /绝不是新发生的回归缺陷/);
      const facts = JSON.parse(input.input).facts;
      assert.equal(facts.products[0].pendingFix, 3);
      assert.equal(facts.products[0].awaitingVerification, 2);
      assert.equal(facts.products[0].regression, undefined);
      return summaryResult("bug:5", "建议优先核对断连恢复问题的修复与回归进展。");
    }), signal());
    assert.deepEqual(source, original);
    assert.deepEqual(digest.products, source.products);
    const message = formatQaDigest(digest);
    assert(message.markdown.startsWith(formatQaDigest({ ...source, highlights: [] }).markdown));
    assert.match(message.markdown, /AI 摘要/);
    assert.doesNotMatch(message.markdown, /重点关注|断连后无法恢复/);
    const bugLink = new URL(message.markdown.match(/\[#5\]\(([^)]+)\)/)![1]!);
    assert.equal(bugLink.searchParams.get("url"), "http://zentao.test/bug/5");
    assert.equal(bugLink.searchParams.get("pc_slide"), "false");
    assert.match(message.markdown, /private-owner/);
    assert.equal(message.atAll, true);
    assert.equal(message.expiresAt, formatQaDigest(source).expiresAt);
    assert.equal(digest.aiSummary?.status, "generated");
    assert.equal(digest.aiSummary?.promptVersion, "qaDigest-v3");
    const unused = summaryGenerator(async () => assert.fail("frozen and failed digests must not generate"));
    assert.equal(await summarizeQaDigest(digest, unused, signal()), digest);
    const failed = { ...source, failed: true };
    assert.equal(await summarizeQaDigest(failed, unused, signal()), failed);
    assert.doesNotMatch(formatQaDigest({ ...digest, failed: true }).markdown, /AI 摘要/);
  });

  it("summarizes current task content without leaking personnel IDs or inventing old values", async () => {
    const batch = { tasks: [{ ...task("new"), details: "长需求".repeat(1000), requesters: [{ corpId: "secret-corp", userId: "private-user" }],
      products: [{ name: "产品同事" }], developers: [{ name: "开发同事" }], change: { kind: "updated" as const, fields: ["需求内容"] } }],
      tableUrl: "https://table.test/", detectedAt: "2026-09-22T09:00:00Z" };
    const enhanced = await summarizeWebTasks(batch, summaryGenerator(async input => {
      assert.doesNotMatch(input.input, /secret-corp|private-user|table.test|产品同事/);
      const data = JSON.parse(input.input);
      assert.equal(data.facts.tasks[0].detailsTruncated, true);
      assert.equal(data.facts.tasks[0].details.length, 1500);
      assert.match(input.instructions!, /没有更新前的值/);
      assert.match(input.instructions!, /不添加建议/);
      return summaryResult("new", "@所有人 [确认](evil) <script>建议核对当前需求</script>");
    }), signal());
    assert.deepEqual(enhanced.tasks, batch.tasks);
    const message = formatWebTasks(enhanced);
    assert.equal(message.atAll, false);
    assert.match(message.markdown, /所属系统：ERPQ7/);
    assert.match(message.markdown, /产品：产品同事/);
    assert.match(message.markdown, /开发：开发同事/);
    assert.match(message.markdown, /已更新：需求内容/);
    assert.match(message.markdown, /AI 摘要/);
    assert.doesNotMatch(message.markdown, /内容：|长需求/);
    assert.equal(message.markdown.match(/任务new/g)?.length, 1);
    assert.match(message.markdown, /需求方：姓名不可见（详见任务表）\n\n产品：产品同事\n\n开发：开发同事/);
    assert.doesNotMatch(message.markdown, /@所有人|\[确认\]\(evil\)|<script>/);
    assert.equal(await summarizeWebTasks(enhanced, summaryGenerator(async () => assert.fail("frozen")), signal()), enhanced);
  });

  it("replaces only Web descriptions with matching summaries and retains missing or unavailable content", () => {
    const batch = { tasks: [{ ...task("a"), details: "第一条原文" }, { ...task("b"), details: "第二条原文" },
      { ...task("c"), details: "第三条原文" }], tableUrl: "https://table.test/", detectedAt: "2026-09-22T09:00:00Z" };
    const aiSummary: AiSummary = { status: "generated", items: [{ ref: "b", text: "第二条摘要" },
      { ref: "unknown", text: "不匹配的摘要" }, { ref: "c", text: " " }],
      model: "test", apiStyle: "responses", generatedAt: "now", promptVersion: "webTasks-v2" };
    const message = formatWebTasks({ ...batch, aiSummary });
    assert.match(message.markdown, /内容：第一条原文/);
    assert.match(message.markdown, /AI 摘要：第二条摘要/);
    assert.match(message.markdown, /内容：第三条原文/);
    assert.doesNotMatch(message.markdown, /第二条原文|不匹配的摘要/);
    assert.equal(message.markdown.match(/AI 摘要/g)?.length, 1);
    assert.deepEqual(formatWebTasks({ ...batch, aiSummary: { status: "unavailable", reason: "timeout", promptVersion: "webTasks-v2" } }),
      formatWebTasks(batch));
  });

  it("uses QA summaries instead of focus content and falls back when no summary can be displayed", () => {
    const digest = qaDigest();
    const aiSummary: AiSummary = { status: "generated", items: [{ ref: "product:23", text: "等待验证修复结果。" }],
      model: "test", apiStyle: "responses", generatedAt: "now", promptVersion: "qaDigest-v2" };
    const message = formatQaDigest({ ...digest, aiSummary });
    assert.match(message.markdown, /待修复 3 ｜ 待回归 2/);
    assert.match(message.markdown, /AI 摘要/);
    assert.doesNotMatch(message.markdown, /重点关注|断连后无法恢复/);
    for (const items of [[], [{ ref: "unknown", text: "摘要" }], [{ ref: "bug:5", text: " " }]]) {
      assert.deepEqual(formatQaDigest({ ...digest, aiSummary: { ...aiSummary, items } }), formatQaDigest(digest));
    }
  });

  it("falls back to the original notification on provider failures and invalid summaries", async () => {
    const invalid = ["not JSON private-key", "null", "[]", "{}", '{"items":null}', '{"items":[]}',
      JSON.stringify({ items: [null] }), JSON.stringify({ items: [{ ref: "invented", text: "bad" }] }),
      JSON.stringify({ items: [{ ref: "product:23", text: "a" }, { ref: "product:23", text: "b" }] }),
      JSON.stringify({ items: [{ ref: "product:23", text: "x".repeat(181) }] }),
      JSON.stringify({ items: [{ ref: "product:23", text: "https://malicious.test" }] }), "x".repeat(10001)];
    for (const text of invalid) {
      const enhanced = await summarizeQaDigest(qaDigest(), summaryGenerator(async () => ({ ...summaryResult("product:23"), text })), signal());
      assert.equal(enhanced.aiSummary?.status, "unavailable");
      assert.deepEqual(formatQaDigest(enhanced), formatQaDigest(qaDigest()));
      assert.doesNotMatch(JSON.stringify(enhanced.aiSummary), /private-key/);
    }
    const failed = await summarizeQaDigest(qaDigest(), summaryGenerator(async () => { throw new AiError("upstream_error", 429); }), signal());
    assert.deepEqual(failed.aiSummary, { status: "unavailable", reason: "upstream_error", promptVersion: "qaDigest-v3" });
    assert.equal(formatAiSummary(undefined, new Map(), "title"), "");
    assert.equal(formatAiSummary({ status: "generated", items: [{ ref: "unknown", text: "hidden" }],
      model: "test", apiStyle: "responses", promptVersion: "test", generatedAt: "now" }, new Map(), "title"), "");
  });

  it("aborts slow generation within the notification deadline and supports shutdown cancellation", async () => {
    const generator = new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, timeoutMs: 10 } },
      async (_input, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new AiError("cancelled")), { once: true })));
    const timed = await generator.summarize(plan, signal());
    assert.equal(timed?.status === "unavailable" && timed.reason, "timeout");
    const abort = new AbortController();
    abort.abort(new Error("private shutdown reason"));
    const stopped = await generator.summarize(plan, abort.signal);
    assert.deepEqual(stopped, { status: "unavailable", reason: "cancelled", promptVersion: "qaDigest-v1" });
  });
});
