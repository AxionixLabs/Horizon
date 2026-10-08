import assert from "node:assert/strict";
import { it } from "node:test";
import { normalizeReleaseEvent } from "../../src/events/release.js";
import { formatRelease } from "../../src/release-formatter.js";
import { normalizePublicationReview } from "../../src/publication-review/event.js";
import { formatPublicationReview } from "../../src/publication-review/formatter.js";
import { publicationReviewer, type PublicationReviewConfig } from "../../src/publication-review/config.js";
import { publicationProjects } from "../../src/events/publication-project.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { gitNotificationRules } from "../../src/events/notification-rules.js";
import { publicationNotificationRules } from "../../src/publication-review/notification-rules.js";
import { reviewPayload } from "../helpers/publication-review-fixture.js";

const release = { status: "success", repository: "neewer/shared-tech/Neewer.Project.Docs", branch: "master",
  version: "release-" + "a".repeat(20), commit: "b".repeat(40), summary: "更新报告", actor: "发布人",
  url: "http://docs.test/web/", pipelineUrl: "http://gitlab.test/pipelines/1", documents: 2, occurredAt: "2026-09-24T02:00:00Z" };
const config: PublicationReviewConfig = { atUserId: "web-reviewer", groups: {
  app: { repository: release.repository + "/app", token: "app".repeat(16) },
  ai: { repository: release.repository + "/ai", token: "ai".repeat(24), atUserId: "ai-reviewer" },
} };

it("identifies all three releases, keeps their deduplication separate and sends them to AstraQA", () => {
  const keys = new Set();
  const engine = new NotificationRuleEngine(gitNotificationRules());
  for (const group of ["web", "app", "ai"] as const) {
    const data = { ...release, group, url: `http://docs.test/${group}/`, summary: `${group.toUpperCase()} · 更新报告` };
    const event = normalizeReleaseEvent(data);
    keys.add(event.dedupKey);
    assert.equal(event.dedupKey, normalizeReleaseEvent(data).dedupKey);
    assert.equal(event.dedupKey, normalizeReleaseEvent({ ...data, group: undefined }).dedupKey);
    const tasks = engine.evaluate(event);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]!.channel, "dingtalk");
    const card = tasks[0]!.message;
    assert.match(card.title, new RegExp(publicationProjects[group].name));
    assert.equal(card.actions![0]!.url, data.url);
    assert.equal(card.actions![0]!.title, publicationProjects[group].action);
    assert.doesNotMatch(card.markdown, /ERP文档中心|同步更新|WEB ·|APP ·|AI ·/);
    assert.match(card.markdown, /✅ 新版本已上线/);
    assert.match(card.markdown, /📦 本次更新/);
    assert.match(card.markdown, /👤 发布人：发布人/);
    assert.equal(card.markdown.split("\n")[0], `### NEEWER · ${publicationProjects[group].name}`);
    const automated = formatRelease({ ...event.payload, actor: "neewer-source-watcher" });
    assert.match(automated.markdown, /发布人：AstraQA（自动发布）/);
    assert.doesNotMatch(automated.markdown, /source-watcher/);
    assert.equal(card.atAll, undefined);
    const empty = formatRelease(normalizeReleaseEvent({ ...data, documents: 0 }).payload);
    assert.match(empty.markdown, /新版本已上线/);
    assert.match(empty.markdown, /当前暂无已发布/);
  }
  assert.equal(keys.size, 3);
  for (const group of ["other", null, 1, "app"]) assert.throws(() => normalizeReleaseEvent({ ...release, group }));
  assert.throws(() => normalizeReleaseEvent({ ...release, group: "web", url: "http://docs.test/" }));
});

it("keeps review links inside their project and avoids inheriting the Web recipient", () => {
  const engine = new NotificationRuleEngine(publicationNotificationRules(config));
  for (const group of ["web", "app", "ai"] as const) {
    const event = normalizePublicationReview({ ...reviewPayload, group,
      repository: group === "web" ? reviewPayload.repository : config.groups![group]!.repository,
      url: `http://docs.test/${group}/admin/?review=${reviewPayload.requestId}` });
    assert.equal(event.payload.group, group);
    const tasks = engine.evaluate(event);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]!.channel, "dingtalk");
    const reviewer = publicationReviewer(config, group);
    assert.equal(reviewer, group === "app" ? undefined : group + "-reviewer");
    const card = tasks[0]!.message;
    assert.equal(card.actions![0]!.url, event.payload.url);
    assert.deepEqual(card.atUserIds, reviewer ? [reviewer] : undefined);
    assert.match(card.title, new RegExp(publicationProjects[group].name));
    assert.match(card.markdown, /\n---\n/);
    const approved = formatPublicationReview({ ...event.payload, status: "approved", actor: "admin" }, reviewer);
    assert.equal(approved.markdown.split("\n")[0], `### NEEWER · ${publicationProjects[group].name}`);
    assert.equal(approved.markdown.split("\n")[2], "**✅ 审核通过**");
    assert.equal(approved.actions![0]!.url, `http://docs.test/${group}/admin/`);
    for (const status of ["pending", "approved", "rejected"] as const) {
      const large = formatPublicationReview({ ...event.payload, status, counts: { added: 1000000, modified: 1000000, removed: 1000000 },
        actor: "人".repeat(64), reason: "原因".repeat(100), aiSummary: "变更：" + "内容".repeat(100) }, "u".repeat(128));
      assert(Array.from(large.markdown).length <= (status === "pending" ? 300 : 180));
      assert.match(large.markdown, /\n---\n/);
    }
  }
  for (const url of ["/app/admin/", "/other/admin/", "/web/other/", "/web/admin/extra"]) {
    assert.throws(() => normalizePublicationReview({ ...reviewPayload, group: "web", url: `http://docs.test${url}?review=${reviewPayload.requestId}` }));
  }
});

it("shows real report titles instead of repeating a technical commit and bounds untrusted title text", () => {
  const data = { ...release, group: "app", url: "http://docs.test/app/", documents: 4,
    summary: "technical deployment commit", reportTitles: ["Studio · V2.1 · 兼容性测试报告", "Home · 功能测试报告", "长标题😀".repeat(20)] };
  const card = formatRelease(normalizeReleaseEvent(data).payload);
  assert.match(card.markdown, /Studio · V2/);
  assert.match(card.markdown, /兼容性测试报告/);
  assert.match(card.markdown, /📄 测试报告/);
  assert.match(card.markdown, /4 份报告/);
  assert.match(card.markdown, /…/);
  assert.doesNotMatch(card.markdown, /technical deployment commit|本次更新/);
  assert(Array.from(card.markdown).length < 400);
  for (const reportTitles of [null, "title", [""], [1], ["x".repeat(161)], ["a", "b", "c", "d"]]) {
    assert.throws(() => normalizeReleaseEvent({ ...data, reportTitles }));
  }
  assert.throws(() => normalizeReleaseEvent({ ...data, documents: 0 }));
  assert.throws(() => normalizeReleaseEvent({ ...data, group: "web", url: "http://docs.test/web/" }));
});

it("shows Web manual changes separately from the published total and bounds each example", () => {
  const data = { ...release, documents: 230, summary: "修改 1 份\n修改：ERPQ7 · 采购操作说明" };
  const card = formatRelease(normalizeReleaseEvent(data).payload);
  assert.match(card.markdown, /本次更新.*\n修改 1 份\n- 修改：ERPQ7 · 采购操作说明/);
  assert.match(card.markdown, /当前已发布 \*\*230 份手册\*\*/);
  const long = formatRelease(normalizeReleaseEvent({ ...data,
    summary: "新增 5 份\n\n" + Array.from({ length: 5 }, () => "新增：" + "😀".repeat(60) + " @all [标题](https://example.com)").join("\n"),
  }).payload);
  const examples = long.markdown.split("\n").filter(line => line.startsWith("- "));
  assert.equal(examples.length, 3);
  assert(examples.every(line => Array.from(line.slice(2)).length <= 48 && line.endsWith("…")));
  assert.doesNotMatch(long.markdown, /https:\/\/example.com|@all/);
});
