import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizePublicationReview } from "../../src/publication-review/event.js";
import { formatPublicationReviewCard, formatPublicationReviewMention } from "../../src/publication-review/formatter.js";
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

  it("renders the approved format with a separately configured mention and a review button", () => {
    const data = normalizePublicationReview({ ...reviewPayload, examples: ["采购 [更新](https://example.com)"] }).payload;
    const mention = formatPublicationReviewMention(data, "reviewer-123");
    assert.deepEqual(mention.atUserIds, ["reviewer-123"]);
    assert.match(mention.markdown, /@reviewer-123.*4 项变更待审核/);
    assert.equal(mention.atAll, undefined);
    const card = formatPublicationReviewCard(data);
    assert.equal(card.title, "NEEWER · 文档发布审核");
    assert.match(card.markdown, /修改 3 项 · 移除 1 项 · 新增 2 项/);
    assert.match(card.markdown, /\\\[更新\\\]/);
    assert.deepEqual(card.actions, [{ title: "查看并确认", url: reviewPayload.url }]);
    assert.match(formatPublicationReviewCard({ ...data, examples: [] }).markdown, /核对具体变更/);
  });
});
