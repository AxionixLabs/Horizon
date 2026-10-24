import assert from "node:assert/strict";
import { it } from "node:test";
import { normalizeReleaseEvent, type PublicationChange } from "../../src/events/release.js";
import { formatRelease } from "../../src/release-formatter.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { gitNotificationRules } from "../../src/events/notification-rules.js";
import { publicationProjects } from "../../src/events/publication-project.js";

function publication(group: PublicationChange["group"], changeType: PublicationChange["changeType"] = "documents"): PublicationChange {
  return { group, version: "release-" + "a".repeat(20), url: `http://docs.example/${group}/`, documents: 2, changeType,
    ...(["code", "mixed"].includes(changeType) ? { codeSummary: "修复目录搜索 (Alice)\n修复正文定位 (Bob)" } : {}),
    ...(["documents", "mixed"].includes(changeType) ? { documentSummary: "修改 1 份\n修改：产品 · 操作说明" } : {}),
  };
}

function batch(publications = [publication("web")]) {
  const first = publications[0]!;
  return { status: "success", repository: "neewer/shared-tech/Neewer.Project.Docs", branch: "master",
    version: first.version, commit: "b".repeat(40), summary: "本次发布汇总", actor: "Developer",
    url: first.url, group: first.group, pipelineUrl: "http://gitlab.example/project/-/pipelines/10", pipelineId: "10",
    documents: publications.reduce((sum, item) => sum + item.documents, 0), occurredAt: "2026-10-24T01:00:00Z", publications };
}

it("sends every one-, two- and three-group combination as a single AstraQA card", () => {
  const engine = new NotificationRuleEngine(gitNotificationRules());
  const groups: PublicationChange["group"][] = ["web", "app", "ai"];
  for (let mask = 1; mask < 8; mask++) {
    const selected = groups.filter((_, index) => mask & (1 << index));
    const event = normalizeReleaseEvent(batch(selected.map(group => publication(group))));
    const tasks = engine.evaluate(event);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]!.channel, "dingtalk");
    const card = tasks[0]!.message;
    assert.equal(card.actions!.length, 2);
    assert.equal(card.actions![0]!.url, selected.length === 1 ? `http://docs.example/${selected[0]}/` : "http://docs.example/");
    if (selected.length > 1) assert.equal(card.actions![0]!.title, "打开内容中心");
    assert.equal(card.actions![1]!.title, "查看发布记录");
    assert.equal(card.actions![1]!.url, event.payload.pipelineUrl);
    assert(card.actions!.every(action => action.openIn === "browser"));
    assert.match(card.markdown, /文档更新/);
    assert.doesNotMatch(card.markdown, /代码更新/);
    assert.doesNotMatch(card.markdown, /当前已发布|涉及服务/);
    for (const group of groups) {
      assert.equal(card.markdown.includes(publicationProjects[group].name), selected.includes(group));
    }
  }
});

it("keeps code and Z-drive changes visible together without report titles hiding code", () => {
  const data = batch([{ ...publication("app", "mixed"), reportTitles: ["本次测试报告"] }]);
  const card = formatRelease(normalizeReleaseEvent(data).payload);
  assert.match(card.markdown, /代码更新.*\n- 修复目录搜索/);
  assert(card.markdown.includes("\\(Alice\\)"));
  assert(card.markdown.includes("修复正文定位 \\(Bob\\)"));
  assert.match(card.markdown, /文档更新.*\n- 修改 1 份/);
  const codeOnly = formatRelease(normalizeReleaseEvent(batch([publication("ai", "code")])).payload);
  assert.match(codeOnly.markdown, /代码更新/);
  assert.doesNotMatch(codeOnly.markdown, /文档更新|修改 1 份|手册|测试报告|当前已发布/);
  assert.doesNotMatch(codeOnly.title, /手册|测试报告/);
  assert.equal(codeOnly.actions![0]!.title, "打开服务");
  assert.equal(codeOnly.actions![0]!.url, "http://docs.example/ai/");
  const configOnly = formatRelease(normalizeReleaseEvent(batch([publication("web", "deployment")])).payload);
  assert.match(configOnly.markdown, /部署配置或运行环境/);
  assert.doesNotMatch(configOnly.markdown, /代码更新|文档更新|手册|测试报告|当前已发布/);
});

it("shows shared code changes once and only includes document groups that changed", () => {
  const changes = [publication("web", "mixed"), publication("app", "code"), publication("ai", "code")];
  const card = formatRelease(normalizeReleaseEvent(batch(changes)).payload);
  assert.match(card.title, /文档平台/);
  assert.match(card.markdown, /\*\*Web 操作手册\*\*/);
  assert.doesNotMatch(card.markdown, /App 测试报告|AI 测试报告|APP 服务|AI 服务|当前已发布|涉及服务/);
  assert.equal(card.markdown.split("**代码更新**").length - 1, 1);
  assert.equal(card.markdown.split("**文档更新**").length - 1, 1);
  const distinct = formatRelease(normalizeReleaseEvent(batch([changes[0]!, { ...changes[1]!, codeSummary: "App-specific change" }])).payload);
  assert.equal(distinct.markdown.split("**代码更新**").length - 1, 2);
  assert.match(distinct.markdown, /\*\*APP 服务\*\*\n\*\*代码更新\*\*\n- App\\-specific change/);
  assert.doesNotMatch(distinct.markdown, /App 测试报告|当前已发布/);
  const separate = formatRelease(normalizeReleaseEvent(batch([
    publication("web"), publication("app", "code"), publication("ai", "code"),
  ])).payload);
  assert.equal(separate.markdown.split("**代码更新**").length - 1, 1);
  assert.match(separate.markdown, /\*\*Web 操作手册\*\*\n\*\*文档更新\*\*/);
  assert.doesNotMatch(separate.markdown, /App 测试报告|AI 测试报告|APP 服务|AI 服务/);
});

it("shows only one code section without empty group sections for a shared code deployment", () => {
  const card = formatRelease(normalizeReleaseEvent(batch([
    publication("web", "code"), publication("app", "code"), publication("ai", "code"),
  ])).payload);
  assert.equal(card.markdown.split("**代码更新**").length - 1, 1);
  assert.match(card.markdown, /修复目录搜索/);
  assert.match(card.markdown, /修复正文定位/);
  assert.doesNotMatch(card.markdown, /手册|测试报告|文档更新|当前已发布|涉及服务|\*\*(?:WEB|APP|AI) 服务\*\*/);
  assert.equal(card.actions!.length, 2);
  assert.equal(card.actions![0]!.title, "打开内容中心");
});

it("uses a pipeline identity across job retries and distinguishes subsequent source releases on the same commit", () => {
  const data = batch();
  const first = normalizeReleaseEvent(data);
  assert.equal(first.dedupKey, normalizeReleaseEvent(data).dedupKey);
  assert.equal(first.dedupKey, normalizeReleaseEvent(batch([publication("web"), publication("app")])).dedupKey);
  assert.notEqual(first.dedupKey, normalizeReleaseEvent({ ...data, pipelineId: "11", pipelineUrl: data.pipelineUrl.replace(/10$/, "11") }).dedupKey);
});

it("bounds untrusted summaries and supports deletion of the last document", () => {
  const change = { ...publication("web"), documents: 0,
    documentSummary: "移除 1 份\n移除：" + "标题".repeat(100) + " @all [link](https://example.com)\n\n" };
  const card = formatRelease(normalizeReleaseEvent(batch([change])).payload);
  assert.match(card.markdown, /移除 1 份/);
  assert.doesNotMatch(card.markdown, /当前已发布/);
  assert.match(card.markdown, /…/);
  assert.doesNotMatch(card.markdown, /@all|https:\/\/example.com/);
});

it("rejects malformed batches, duplicate groups, mismatched totals and missing or contradictory summaries", () => {
  const data = batch();
  for (const override of [
    { pipelineId: undefined }, { pipelineId: "0" }, { pipelineId: "x" }, { pipelineId: "1" },
    { publications: undefined }, { publications: [] }, { publications: "invalid" },
    { publications: [null] }, { publications: [[]] }, { publications: [publication("web"), publication("web")] },
    { publications: Array.from({ length: 4 }, () => publication("web")) },
    { documents: 3 }, { version: "release-" + "c".repeat(20) },
    { publications: [{ ...publication("web"), url: "http://other.example/web/" }] },
    { publications: [{ ...publication("web"), group: undefined, url: "http://docs.example/" }] },
    { publications: [{ ...publication("web"), changeType: "unknown" }] },
    { publications: [{ ...publication("web"), documentSummary: " " }] },
    { publications: [{ ...publication("web"), documentSummary: 1 }] },
    { publications: [{ ...publication("web"), documentSummary: "x".repeat(1001) }] },
    { publications: [{ ...publication("web"), codeSummary: "unexpected" }] },
  ]) assert.throws(() => normalizeReleaseEvent({ ...data, ...override }));
  assert.throws(() => normalizeReleaseEvent(batch([{ ...publication("app", "code"), reportTitles: ["Old report"] }])));
});
