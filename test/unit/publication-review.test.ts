import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePublicationReview } from "../../src/publication-review/event.js";
import { formatPublicationReview } from "../../src/publication-review/formatter.js";
import { reviewPayload } from "../helpers/publication-review-fixture.js";

describe("publication review events", () => {
  it("keeps retries traceable and separates new review batches", () => {
    const event = normalizePublicationReview(reviewPayload);
    assert.equal(event.id, normalizePublicationReview(reviewPayload).id);
    assert.equal(event.dedupKey, normalizePublicationReview(reviewPayload).dedupKey);
    const other = normalizePublicationReview({ ...reviewPayload, requestId: "c".repeat(32),
      url: "http://manuals.example/admin/?review=" + "c".repeat(32) });
    assert.notEqual(event.dedupKey, other.dedupKey);
    assert.equal(event.type, "publication_review");
    assert.equal(event.source, "api");
  });

  it("rejects invalid batches, counts, summary and unsafe or unbound URLs", () => {
    for (const input of [null, [], {}, { ...reviewPayload, repository: " " },
      { ...reviewPayload, requestId: "a".repeat(33) }, { ...reviewPayload, requestId: "bad" },
      { ...reviewPayload, snapshotId: "bad" }, { ...reviewPayload, occurredAt: "bad" },
      { ...reviewPayload, status: "approved" }, { ...reviewPayload, url: "not-url" },
      { ...reviewPayload, url: "javascript:alert(1)" },
      { ...reviewPayload, url: reviewPayload.url.replace("http://", "http://user:pass@") },
      { ...reviewPayload, url: reviewPayload.url + "#fragment" },
      { ...reviewPayload, url: reviewPayload.url + "&review=" + "a".repeat(32) },
      { ...reviewPayload, url: reviewPayload.url.replace("a".repeat(32), "c".repeat(32)) },
      { ...reviewPayload, counts: [] }, { ...reviewPayload, counts: null },
      { ...reviewPayload, counts: { modified: 0, removed: 0, added: 2 } },
      ...[-1, 1.5, "3", 1_000_001].map(modified => ({ ...reviewPayload, counts: { ...reviewPayload.counts, modified } })),
      ...[null, [1], [""], ["a".repeat(161)], Array(6).fill("title")].map(examples => ({ ...reviewPayload, examples })),
    ]) assert.throws(() => normalizePublicationReview(input));
  });

  it("combines the userId mention, changes and review button into one ActionCard", () => {
    const data = normalizePublicationReview({ ...reviewPayload, examples: ["采购 [更新](https://example.com)"] }).payload;
    const card = formatPublicationReview(data, "reviewer-123");
    assert.deepEqual(card.atUserIds, ["reviewer-123"]);
    assert.match(card.markdown, /\n@reviewer-123\n/);
    assert.equal(card.atAll, undefined);
    assert.equal(card.title, "NEEWER · 文档发布审核");
    assert.match(card.markdown, /修改 3 项 · 移除 1 项 · 新增 2 项/);
    assert.match(card.markdown, /\\\[更新\\\]/);
    assert.deepEqual(card.actions, [{ title: "查看并确认", url: reviewPayload.url }]);
    assert.ok(!card.markdown.includes(`[查看并确认]`));
    assert.match(formatPublicationReview({ ...data, examples: [] }, "reviewer-123").markdown, /核对具体变更/);
  });

  it("keeps review decisions separate from reminders and requires the rejection reason", () => {
    const pending = normalizePublicationReview(reviewPayload);
    const approved = normalizePublicationReview({ ...reviewPayload, status: "approved", actor: "admin" });
    const rejected = normalizePublicationReview({ ...reviewPayload, status: "rejected", actor: "admin", reason: "请更新 [截图](https://example.com)" });
    assert.equal(new Set([pending.id, approved.id, rejected.id]).size, 3);
    assert.equal(approved.id, normalizePublicationReview(approved.payload).id);
    const accepted = formatPublicationReview(approved.payload, "reviewer-123");
    assert.match(accepted.markdown, /管理员已同意/);
    assert.ok(accepted.markdown.includes("审核人：" + "admin"));
    assert.match(accepted.markdown, /将自动构建发布/);
    assert.equal(accepted.atUserIds, undefined);
    assert.deepEqual(accepted.actions, [{ title: "查看发布管理", url: "http://manuals.example/admin/" }]);
    const denied = formatPublicationReview(rejected.payload, "reviewer-123");
    assert.match(denied.markdown, /管理员已拒绝/);
    assert.match(denied.markdown, /\\\[截图\\\]/);
    assert.match(denied.markdown, /本批次不发布/);
    assert.deepEqual(denied.actions, [{ title: "查看发布管理", url: "http://manuals.example/admin/" }]);
    for (const input of [{ ...reviewPayload, status: "other" },
      { ...reviewPayload, status: "approved", actor: "" },
      { ...reviewPayload, status: "rejected", actor: "admin" },
      { ...reviewPayload, status: "rejected", actor: "admin", reason: " " },
      { ...reviewPayload, status: "rejected", actor: "admin", reason: "x".repeat(1001) },
    ]) assert.throws(() => normalizePublicationReview(input));
  });
});
