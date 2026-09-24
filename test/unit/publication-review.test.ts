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
      { ...reviewPayload, aiUnavailable: "true" }, { ...reviewPayload, status: "approved", actor: "admin", aiUnavailable: true },
      { ...reviewPayload, url: "javascript:alert(1)" },
      { ...reviewPayload, url: reviewPayload.url.replace("http://", "http://user:pass@") },
      { ...reviewPayload, url: reviewPayload.url + "#fragment" },
      { ...reviewPayload, url: reviewPayload.url + "&review=" + "a".repeat(32) },
      { ...reviewPayload, url: reviewPayload.url.replace("a".repeat(32), "c".repeat(32)) },
      { ...reviewPayload, counts: [] }, { ...reviewPayload, counts: null },
      { ...reviewPayload, counts: { modified: 0, removed: 0, added: 0 } },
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
    assert.equal(card.title, "NEEWER · 文档待审");
    assert.match(card.markdown, /新增 2 项 · 修改 3 项 · 移除 1 项/);
    assert.match(card.markdown, /采购 更新/);
    assert.doesNotMatch(card.markdown, /https?:|\]\(/);
    assert.deepEqual(card.actions, [{ title: "查看并确认", url: reviewPayload.url, openIn: "workspace" }]);
    assert.ok(!card.markdown.includes(`[查看并确认]`));
    assert.match(card.markdown, /\n---\n/);
    assert.match(formatPublicationReview({ ...data, aiUnavailable: true }, "reviewer").markdown, /AI 暂不可用，已转人工确认/);
    assert.match(formatPublicationReview({ ...data, examples: [] }, "reviewer-123").markdown, /管理页中的变更清单/);
  });

  it("shows the deletion summary while retaining human confirmation and accepts AI-reviewed additions", () => {
    const data = normalizePublicationReview({ ...reviewPayload, aiSummary: "移除旧版采购说明。" }).payload;
    const card = formatPublicationReview(data, "reviewer-123");
    assert.match(card.markdown, /\*\*变更\*\*：移除旧版采购说明/);
    assert.match(card.markdown, /文档待审/);
    assert.ok(!card.markdown.includes("本次涉及"));
    assert.throws(() => normalizePublicationReview({ ...data, status: "approved", actor: "AI", reviewMode: "ai" }));
    assert.throws(() => normalizePublicationReview({ ...data, aiSummary: " " }));
    assert.throws(() => normalizePublicationReview({ ...data, reviewMode: "other" }));
    const added = normalizePublicationReview({ ...data, counts: { added: 1, modified: 0, removed: 0 }, status: "approved", actor: "AI", reviewMode: "ai" });
    assert.match(formatPublicationReview(added.payload, "reviewer-123").markdown, /自动审核通过/);
  });

  it("keeps review decisions separate from reminders and requires the rejection reason", () => {
    const pending = normalizePublicationReview(reviewPayload);
    const approved = normalizePublicationReview({ ...reviewPayload, status: "approved", actor: "admin" });
    const rejected = normalizePublicationReview({ ...reviewPayload, status: "rejected", actor: "admin", reason: "请更新 [截图](https://example.com)" });
    assert.equal(new Set([pending.id, approved.id, rejected.id]).size, 3);
    assert.equal(approved.id, normalizePublicationReview(approved.payload).id);
    const accepted = formatPublicationReview(approved.payload, "reviewer-123");
    assert.match(accepted.markdown, /审核通过/);
    assert.ok(accepted.markdown.includes("审核人：" + "admin"));
    assert.match(accepted.markdown, /将自动构建发布/);
    assert.equal(accepted.atUserIds, undefined);
    assert.deepEqual(accepted.actions, [{ title: "查看发布管理", url: "http://manuals.example/admin/", openIn: "workspace" }]);
    const denied = formatPublicationReview(rejected.payload, "reviewer-123");
    assert.match(denied.markdown, /审核未通过/);
    assert.match(denied.markdown, /请更新 截图/);
    assert.doesNotMatch(denied.markdown, /https?:|\]\(/);
    assert.match(denied.markdown, /本批次不发布/);
    assert.deepEqual(denied.actions, [{ title: "查看发布管理", url: "http://manuals.example/admin/", openIn: "workspace" }]);
    for (const input of [{ ...reviewPayload, status: "other" },
      { ...reviewPayload, status: "approved", actor: "" },
      { ...reviewPayload, status: "rejected", actor: "admin" },
      { ...reviewPayload, status: "rejected", actor: "admin", reason: " " },
      { ...reviewPayload, status: "rejected", actor: "admin", reason: "x".repeat(1001) },
    ]) assert.throws(() => normalizePublicationReview(input));
  });

  it("turns a long review into one bounded overview and two concerns without repeating it in the result", () => {
    const aiSummary = "本次新增 USQ8（WMSQ8）系统操作手册及配图，覆盖登录、出库、中转、售后、产品管理和仓库盘点。\n"
      + Array.from({ length: 8 }, (_, index) => `${index + 1}. 新增业务页面说明，详细记录查询条件、操作流程和配套界面截图。`).join(" ")
      + "\n需人工介入的原因：第一，B&H订单出库页面存在系统报错，无法取得可操作界面；第二，部分核心流程未用真实单据验证；第三，部分正文被截断；第四，配图未完成核对。综上，需人工审查。";
    const data = normalizePublicationReview({ ...reviewPayload, counts: { added: 123, modified: 0, removed: 0 }, aiSummary }).payload;
    const pending = formatPublicationReview(data, "reviewer-123");
    assert.ok(Array.from(pending.markdown).length <= 300);
    assert.equal(pending.markdown.split("\n").filter(line => line.startsWith("- ")).length, 2);
    assert.match(pending.markdown, /USQ8（WMSQ8）/);
    assert.match(pending.markdown, /B&H订单出库页面存在系统报错/);
    assert.match(pending.markdown, /部分核心流程未用真实单据验证/);
    assert.doesNotMatch(pending.markdown, /修改 0|移除 0|详细记录查询条件|综上|AI 变更摘要/);
    assert.equal(data.aiSummary, aiSummary); // Keep the complete evidence and stored audit data.
    for (const status of ["approved", "rejected"] as const) {
      const result = formatPublicationReview({ ...data, status, actor: "admin", reason: "请补充验证结果。" }, "reviewer-123");
      assert.ok(Array.from(result.markdown).length <= 180);
      assert.match(result.markdown, /审核人：admin/);
      assert.doesNotMatch(result.markdown, /USQ8|B&H|待确认|变更摘要|需人工/);
      assert.equal(result.atUserIds, undefined);
    }
  });

  it("enforces fixed lines and character budgets even with long mentions, Markdown, links and Unicode", () => {
    for (const fragment of ["*_[测试](https://example.com) @all\n", "😀𠀀", "长标题"]) {
      const data = normalizePublicationReview({ ...reviewPayload,
        counts: { added: 1_000_000, modified: 1_000_000, removed: 1_000_000 },
        aiSummary: `变更：${fragment.repeat(15)}\n待确认：${fragment.repeat(15)}；另一项待确认。`,
      }).payload;
      const pending = formatPublicationReview(data, "u".repeat(128));
      assert.ok(Array.from(pending.markdown).length <= 300);
      assert.ok(pending.markdown.split("\n").filter(Boolean).length <= 9);
      assert.match(pending.markdown, /包含移除操作/);
      assert.doesNotMatch(pending.markdown, /https?:|@all/);
      assert.doesNotThrow(() => encodeURIComponent(pending.markdown));
      assert.deepEqual(pending.atUserIds, ["u".repeat(128)]);
      const rejected = formatPublicationReview({ ...data, status: "rejected", actor: fragment.repeat(2),
        reason: fragment.repeat(30) }, "reviewer");
      assert.ok(Array.from(rejected.markdown).length <= 180);
      assert.ok(rejected.markdown.split("\n").filter(Boolean).length <= 7);
      assert.doesNotMatch(rejected.markdown, /https?:|@all/);
    }
  });
});


describe("publication review updates", () => {
  const update = { previousRequestId: "c".repeat(32), counts: { added: 0, modified: 2, removed: 0 }, examples: ["采购订单", "登录指南"] };
  it("separates true changes since delivery from total pending items within the card budget", () => {
    const data = normalizePublicationReview({ ...reviewPayload, counts: { added: 123, modified: 0, removed: 0 },
      update, aiSummary: "不应该重复整批摘要。" }).payload;
    const card = formatPublicationReview(data, "reviewer");
    assert.equal(card.title, "NEEWER · 待审更新");
    assert.match(card.markdown, /待发布：新增 123 项/);
    assert.match(card.markdown, /较上次通知：修改 2 项/);
    assert.match(card.markdown, /采购订单、登录指南/);
    assert.doesNotMatch(card.markdown, /整批摘要|修改 0|待确认/);
    assert.deepEqual(card.actions, [{ title: "查看并确认", url: reviewPayload.url, openIn: "workspace" }]);
    for (const examples of [[], ["😀*".repeat(70), "x".repeat(160)]]) {
      const huge = { added: 1_000_000, modified: 1_000_000, removed: 1_000_000 };
      const rendered = formatPublicationReview({ ...data, counts: huge, update: { ...update, counts: huge, examples } }, "u".repeat(128));
      assert.ok(Array.from(rendered.markdown).length <= 300);
      assert.ok(rendered.markdown.split("\n").filter(Boolean).length <= 8);
      assert.doesNotThrow(() => encodeURIComponent(rendered.markdown));
    }
  });
  it("rejects unbound, empty, malformed and result-attached update summaries", () => {
    for (const value of [null, [], {}, { ...update, previousRequestId: reviewPayload.requestId },
      { ...update, previousRequestId: "bad" }, { ...update, counts: null },
      ...[-1, "1", 1.5, 1_000_001].map(added => ({ ...update, counts: { ...update.counts, added } })),
      { ...update, counts: { added: 0, modified: 0, removed: 0 } },
      ...[null, [""], ["x".repeat(161)], ["a", "b", "c"]].map(examples => ({ ...update, examples })),
    ]) assert.throws(() => normalizePublicationReview({ ...reviewPayload, update: value }));
    assert.throws(() => normalizePublicationReview({ ...reviewPayload, update, status: "approved", actor: "admin" }));
  });
});
