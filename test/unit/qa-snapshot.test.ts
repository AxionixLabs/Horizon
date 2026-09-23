import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatQaDigest } from "../../src/reporting/formatter.js";
import { InMemoryQaReportRepository } from "../../src/reporting/repository.js";
import { backlog, compareSnapshots, createSnapshot, initialBaseline, reportScope, totals } from "../../src/reporting/snapshot.js";
import { qaAt, qaBug, qaData, qaSettings } from "../helpers/qa-snapshot-fixture.js";

describe("QA daily evidence and fixed backlog", () => {
  it("adds a Friday review without an extra message or unsupported weekly numbers", () => {
    const bugs = qaData([qaBug(1, { openedAt: qaAt("2026-08-01").getTime() })]);
    const week = createSnapshot(bugs, qaSettings, qaAt("2026-09-11"));
    const yesterday = createSnapshot(bugs, qaSettings, qaAt("2026-09-17"));
    const current = createSnapshot(bugs, qaSettings, qaAt("2026-09-18"), initialBaseline(week), yesterday, undefined, week);
    assert.equal(current.digest.highlights.length, 1);
    assert.match(formatQaDigest(current.digest).markdown, /周五回顾.*创建满 30 天仍待修复 1.*净变化 0/);
    assert.match(formatQaDigest(week.digest).markdown, /暂无上周同期基线/);
  });
  it("keeps postponed and other resolutions separate, and never counts missing bugs as closed", () => {
    const first = createSnapshot(qaData([qaBug(1), qaBug(2), qaBug(3, { status: "resolved", resolution: "fixed" }),
      qaBug(4, { status: "resolved", resolution: "postponed" }), qaBug(5, { status: "resolved", resolution: "willnotfix" }),
      qaBug(6, { status: "closed" })]), qaSettings, qaAt());
    const baseline = initialBaseline(first);
    assert.equal(baseline.bugs.length, 5);
    assert.deepEqual(totals(first.data), { active: 2, regression: 1, postponed: 1, other: 1 });
    const next = createSnapshot(qaData([qaBug(1, { status: "closed" }), qaBug(2, { status: "resolved", resolution: "fixed" }),
      qaBug(3), qaBug(4, { status: "resolved", resolution: "postponed" }), qaBug(6, { status: "closed" }),
      qaBug(7, { openedAt: qaAt("2026-09-23").getTime() - 1000 })]), qaSettings, qaAt("2026-09-23"), baseline, first);
    assert.deepEqual(next.digest.backlog, { date: "2026-09-22", total: 5, active: 1, regression: 1, postponed: 1, other: 0, closed: 1, missing: 1 });
    assert.deepEqual(next.digest.comparison?.delta, { active: 0, regression: 0, postponed: 0, other: -1 });
    assert.deepEqual(next.digest.comparison?.items.map(item => [item.id, item.changes]), [
      [1, ["关闭"]], [2, ["转待回归"]], [3, ["重新激活"]], [5, ["移出范围 / 待核实"]], [7, ["新建"]],
    ]);
    assert.equal(next.digest.baselineStatus, "available");
    assert.match(formatQaDigest(next.digest).markdown, /待修复 2（持平）/);
    assert.match(formatQaDigest(next.digest).markdown, /09-22 首日清单：已闭环 1\/5 · 待核实 1/);
    const reopened = qaData([qaBug(1)]);
    assert.equal(backlog(reopened, baseline).closed, 0);
    assert.equal(backlog(reopened, baseline).missing, 4);
  });

  it("distinguishes scope entries, reassignment, title, priority, system and resolution changes", () => {
    const first = createSnapshot(qaData([qaBug(1), qaBug(2, { status: "resolved", resolution: "duplicate" }),
      qaBug(3), qaBug(4)]), qaSettings, qaAt());
    const next = createSnapshot(qaData([qaBug(1, { product: 14, ownerAccount: "other", title: "新标题", priority: 1 }),
      qaBug(2, { status: "resolved", resolution: "willnotfix" }), qaBug(3, { status: "resolved", resolution: "postponed" }),
      qaBug(4, { status: "resolved", resolution: "duplicate" }), qaBug(5)]), qaSettings, qaAt("2026-09-23"));
    const changes = compareSnapshots(next, first, qaSettings.baseUrl);
    assert.deepEqual(changes.items[0]?.changes, ["所属系统变化", "改派", "优先级变化", "标题变化"]);
    assert.deepEqual(changes.items.slice(1).map(item => item.changes), [["解决方式变化"], ["延期"], ["其他处置"], ["新增进入范围"]]);
    assert.equal(changes.items[0]?.product, "SZQ8WMS");
  });

  it("uses yesterday only and keeps holiday changes since the previous report", () => {
    const first = createSnapshot(qaData(), qaSettings, qaAt("2026-09-18"));
    const baseline = initialBaseline(first);
    const yesterday = createSnapshot(qaData([qaBug(1), qaBug(2)]), qaSettings, qaAt("2026-09-20"), baseline);
    const today = createSnapshot(yesterday.data, qaSettings, qaAt("2026-09-21"), baseline, yesterday, first);
    assert.equal(today.digest.comparison?.items.length, 0);
    assert.equal(today.digest.sinceReport?.date, "2026-09-18");
    assert.deepEqual(today.digest.sinceReport?.items[0]?.changes, ["新增进入范围"]);
    assert.match(formatQaDigest(today.digest).markdown, /自 09-18 快照：新建、转待回归、关闭、重新激活均为 0/);
    const missing = createSnapshot(qaData(), qaSettings, qaAt("2026-09-22"), baseline, first);
    assert.equal(missing.digest.baselineStatus, "missing");
    assert.equal(missing.digest.comparison, undefined);
    assert.match(formatQaDigest(missing.digest).markdown, /暂无可比昨日基线/);
    const changedScope = createSnapshot(qaData(), { ...qaSettings, products: ["12"] }, qaAt("2026-09-21"), undefined, yesterday);
    assert.equal(changedScope.digest.comparison, undefined);
    assert.notEqual(reportScope(qaSettings), reportScope({ ...qaSettings, profile: "app" }));
    assert.equal(reportScope(qaSettings), reportScope({ ...qaSettings, products: ["14", "12"] }));
  });

  it("suppresses unchanged ordinary issues, preserves P1, and reintroduces age milestones and changed priorities", () => {
    const first = createSnapshot(qaData([qaBug(1, { priority: 1 }), qaBug(2),
      qaBug(3, { openedAt: qaAt("2026-09-16").getTime() }), qaBug(4)]), qaSettings, qaAt());
    const next = createSnapshot(qaData([qaBug(1, { priority: 1 }), qaBug(2), qaBug(3, { openedAt: qaAt("2026-09-16").getTime() }),
      qaBug(4, { priority: 1 })]), qaSettings, qaAt("2026-09-23"), initialBaseline(first), first);
    assert.deepEqual(next.digest.highlights.map(bug => bug.id), [4, 1, 3]);
    const lateYesterday = createSnapshot(qaData([qaBug(8, { openedAt: Date.parse("2026-09-22T18:00:00+08:00"), priority: 0, owner: "" })]), qaSettings, qaAt("2026-09-23"));
    assert.match(formatQaDigest(lateYesterday.digest).markdown, /创建不足 1 天/);
    assert.doesNotMatch(formatQaDigest(lateYesterday.digest).markdown, /今日新建/);
  });

  it("freezes one daily snapshot and retains the initial backlog when old snapshots expire", async () => {
    const repo = new InMemoryQaReportRepository();
    const first = createSnapshot(qaData(), qaSettings, qaAt());
    await repo.insert(first);
    const modified = structuredClone(first);
    modified.data[0]!.bugs = [];
    await repo.insert(modified);
    assert.equal((await repo.get(first.scope, first.date))!.data[0]!.bugs.length, 1);
    const newer = createSnapshot(qaData([qaBug(2)]), qaSettings, qaAt("2026-12-25"));
    await repo.insert(newer);
    assert.equal(await repo.get(first.scope, first.date), undefined);
    assert.deepEqual((await repo.baseline(first.scope))?.bugs.map(bug => bug.id), [1]);
    assert.equal((await repo.list(first.scope)).length, 1);
    await repo.exclusive(first.scope, async () => {
      assert.equal(await repo.exclusive(first.scope, async () => assert.fail("concurrent lock")), undefined);
    });
    await assert.rejects(repo.exclusive(first.scope, async () => { throw new Error("release lock"); }));
    assert.equal(await repo.exclusive(first.scope, async () => "recovered"), "recovered");
  });

  it("renders a normal Web ActionCard with deterministic facts and no duplicate AI body", () => {
    const snapshot = createSnapshot(qaData([qaBug(1, { priority: 1, owner: "开发@所有人", title: "原始长标题" })]), qaSettings, qaAt());
    snapshot.digest.aiSummary = { status: "generated", items: [{ ref: "bug:1", text: "简洁问题摘要" }],
      model: "test", apiStyle: "responses", generatedAt: qaAt().toISOString(), promptVersion: "qaDigest-v3" };
    const card = formatQaDigest(snapshot.digest);
    assert.equal(card.title, "Web QA 日报 · 09-22");
    assert.equal(card.atAll, false);
    assert.match(card.actions![0]!.url, /profile=web.*date=2026-09-22/);
    assert.match(card.markdown, /简洁问题摘要/);
    assert.match(card.markdown, /开发＠所有人/);
    assert.doesNotMatch(card.markdown, /原始长标题|补发|\n---/);
    assert.match(card.markdown, /首次建立基线/);
    assert.equal(formatQaDigest({ ...snapshot.digest, profile: "app" }).atAll, true);
  });
});
