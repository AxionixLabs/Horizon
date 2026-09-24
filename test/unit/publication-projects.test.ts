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
    const approved = formatPublicationReview({ ...event.payload, status: "approved", actor: "admin" }, reviewer);
    assert.equal(approved.actions![0]!.url, `http://docs.test/${group}/admin/`);
    for (const status of ["pending", "approved", "rejected"] as const) {
      const large = formatPublicationReview({ ...event.payload, status, counts: { added: 1000000, modified: 1000000, removed: 1000000 },
        actor: "人".repeat(64), reason: "原因".repeat(100), aiSummary: "变更：" + "内容".repeat(100) }, "u".repeat(128));
      assert(Array.from(large.markdown).length <= (status === "pending" ? 300 : 180));
    }
  }
  for (const url of ["/app/admin/", "/other/admin/", "/web/other/", "/web/admin/extra"]) {
    assert.throws(() => normalizePublicationReview({ ...reviewPayload, group: "web", url: `http://docs.test${url}?review=${reviewPayload.requestId}` }));
  }
});
