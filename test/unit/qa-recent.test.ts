import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InMemoryQaReportRepository } from "../../src/reporting/repository.js";
import { readRecentQaReport } from "../../src/reporting/recent.js";
import { createSnapshot, reportScope, type QaSnapshot } from "../../src/reporting/snapshot.js";
import { renderQaPage } from "../../src/reporting/page.js";
import { qaBugUrl, qaProjectBugs, qaQuery, qaUnresolved, qaWeek } from "../../frontend/features/reports/qa-model.js";
import { qaAt, qaBug, qaData, qaSettings } from "../helpers/qa-snapshot-fixture.js";

const options = { profile: "web" as const, scope: reportScope(qaSettings), baseUrl: qaSettings.baseUrl };

describe("recent QA project review", () => {
  it("limits dates to seven Beijing calendar days, without dropping old unresolved bugs or reading older snapshots", async t => {
    const repository = new InMemoryQaReportRepository();
    for (let day = 14; day <= 24; day++) await repository.insert(createSnapshot(qaData(), qaSettings, qaAt(`2026-09-${day}`)));
    const get = t.mock.method(repository, "get"), baseline = t.mock.method(repository, "baseline"), insert = t.mock.method(repository, "insert");
    const view = (await readRecentQaReport(repository, options, new Date("2026-09-22T16:00:00Z")))!;
    assert.deepEqual(view.window, { from: "2026-09-17", to: "2026-09-23" });
    assert.deepEqual(view.days.map(day => day.date), [23, 22, 21, 20, 19, 18, 17].map(day => `2026-09-${day}`));
    assert.equal(view.snapshot!.projects[0]!.bugs[0]!.openedAt, Date.parse("2026-09-01T01:00:00Z"));
    assert.equal(view.snapshot!.totals.active, 1);
    assert.deepEqual(get.mock.calls.map(call => call.arguments[1]), ["2026-09-23", "2026-09-22"]);
    assert.equal(baseline.mock.callCount(), 0);
    assert.equal(insert.mock.callCount(), 0);
    assert.equal("backlog" in view.days[0]!, false);
    const earliest = (await readRecentQaReport(repository, { ...options, date: "2026-09-17" }, qaAt("2026-09-23")))!;
    assert.equal(earliest.snapshot!.comparison, undefined);
    assert.equal(get.mock.calls.at(-1)!.arguments[1], "2026-09-17");
    assert.equal(get.mock.callCount(), 3);
  });

  it("falls back from expired or future links, but leaves a missing in-window date explicitly empty", async () => {
    const repository = new InMemoryQaReportRepository();
    await repository.insert(createSnapshot(qaData(), qaSettings, qaAt("2026-09-21")));
    await repository.insert(createSnapshot(qaData(), qaSettings, qaAt("2026-09-23")));
    for (const date of ["2026-09-16", "2026-09-24"]) {
      const view = (await readRecentQaReport(repository, { ...options, date }, qaAt("2026-09-23")))!;
      assert.equal(view.selectionReset, true);
      assert.equal(view.selectedDate, "2026-09-23");
      assert.equal(view.snapshot!.comparison, undefined, "missing yesterday cannot be bridged to an earlier snapshot");
    }
    const missing = (await readRecentQaReport(repository, { ...options, date: "2026-09-22" }, qaAt("2026-09-23")))!;
    assert.equal(missing.selectedDate, "2026-09-22");
    assert.equal(missing.snapshot, undefined);
    assert.equal(missing.selectionReset, false);
    const expired = (await readRecentQaReport(repository, options, qaAt("2026-10-01")))!;
    assert.deepEqual(expired.days, []);
    assert.equal(expired.snapshot, undefined);
    assert.equal(expired.selectedDate, undefined);
  });

  it("keeps disappeared projects for verification, separates statuses and sorts deterministically", async () => {
    const repository = new InMemoryQaReportRepository();
    await repository.insert(createSnapshot(qaData([qaBug(1, { product: 14 })]), qaSettings, qaAt("2026-09-22")));
    const snapshot = createSnapshot([{ product: { id: 12, name: "ERPQ7" }, bugs: [
      qaBug(4, { priority: 0, status: "resolved", resolution: "postponed" }), qaBug(3, { status: "closed" }),
      qaBug(2), qaBug(6, { priority: 1, openedAt: qaAt().getTime(), status: "resolved", resolution: "fixed" }),
      qaBug(5, { priority: 1, status: "resolved", resolution: "duplicate" }),
    ] }], qaSettings, qaAt("2026-09-23"));
    snapshot.digest.aiSummary = { status: "generated", items: [{ ref: "bug:2", text: "已冻结的观察" }],
      model: "test", apiStyle: "responses", generatedAt: snapshot.collectedAt, promptVersion: "qaDigest-v3" };
    await repository.insert(snapshot);
    const view = (await readRecentQaReport(repository, options, qaAt("2026-09-23")))!;
    assert.deepEqual(view.snapshot!.projects.map(project => project.id), [12, 14]);
    assert.deepEqual(view.snapshot!.projects[0]!.bugs.map(bug => bug.id), [5, 6, 2, 3, 4]);
    assert.deepEqual(view.snapshot!.totals, { active: 1, regression: 1, postponed: 1, other: 1 });
    assert.equal(qaUnresolved(view.snapshot!.totals), 4);
    assert.deepEqual(view.snapshot!.observations, ["已冻结的观察"]);
    assert.deepEqual(view.snapshot!.projects[1]!.changes[0]!.changes, ["移出范围 / 待核实"]);
    assert.deepEqual(view.snapshot!.projects[1]!.bugs, []);
    assert.equal(qaProjectBugs(view.snapshot!.projects[0]!, false, "").length, 4);
    assert.equal(qaProjectBugs(view.snapshot!.projects[0]!, true, "ERPq7").length, 5);
    assert.deepEqual(qaProjectBugs(view.snapshot!.projects[0]!, true, "问题 3").map(bug => bug.id), [3]);
    assert.equal(qaProjectBugs(view.snapshot!.projects[0]!, true, "测试用户").length, 5);
    assert.equal(qaProjectBugs(view.snapshot!.projects[0]!, false, "无匹配").length, 0);
  });

  it("rejects mismatched selected snapshots and never compares a mismatched previous snapshot", async () => {
    const snapshot = createSnapshot(qaData(), qaSettings, qaAt("2026-09-23"));
    const repository = new InMemoryQaReportRepository();
    await repository.insert(snapshot);
    const previous = createSnapshot(qaData(), qaSettings, qaAt("2026-09-22"));
    for (const patch of [{ profile: "app" as const }, { scope: "other" }, { date: "2026-09-21" }]) {
      repository.get = async () => ({ ...snapshot, ...patch });
      assert.equal(await readRecentQaReport(repository, options, qaAt("2026-09-23")), undefined);
      repository.get = async (_scope, date) => date === snapshot.date ? snapshot : { ...previous, ...patch };
      assert.equal((await readRecentQaReport(repository, options, qaAt("2026-09-23")))!.snapshot!.comparison, undefined);
    }
  });

  it("keeps query filters safe and renders missing, empty and expired views without old history", async () => {
    assert.equal(qaQuery("#qa?profile=other&date=2026-09-23&compare=2000-01-01&scope=abc&all=1").toString(), "profile=app&scope=abc&date=2026-09-23&all=1");
    assert.equal(qaQuery("#qa?profile=web&all=0").toString(), "profile=web");
    assert.deepEqual(qaWeek({ from: "2026-12-26", to: "2027-01-01" }), ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
    assert.equal(qaBugUrl("invalid", 1), undefined);
    assert.equal(qaBugUrl("ftp://private.test/", 1), undefined);
    assert.match(qaBugUrl(qaSettings.baseUrl, 1)!, /bug-view-1.html$/);
    const repository = new InMemoryQaReportRepository();
    const empty = (await readRecentQaReport(repository, { ...options, date: "2026-09-22" }, qaAt("2026-09-23")))!;
    assert.match(renderQaPage(empty), /9月22日 尚无日报/);
    const snapshot: QaSnapshot = createSnapshot([], qaSettings, qaAt("2026-09-23"));
    await repository.insert(snapshot);
    const view = (await readRecentQaReport(repository, { ...options, date: "2026-09-01" }, qaAt("2026-09-23")))!;
    assert.match(renderQaPage(view), /已切换至最近可用日报/);
    assert.match(renderQaPage(view), /本次快照没有项目数据/);
    assert.doesNotMatch(renderQaPage(view), /初始遗留|近期回顾|首日未闭环/);
    view.snapshot!.projects.push({ id: 12, name: "<项目>", totals: view.snapshot!.totals, changes: [], bugs: [qaBug(1, { owner: "", priority: 0 })] });
    for (const baseUrl of ["invalid", "ftp://private.test/", "https://user:password@private.test/"]) {
      const page = renderQaPage({ ...view, baseUrl });
      assert.match(page, /&lt;项目&gt;/);
      assert.match(page, /href="#"/);
      assert.match(page, /未指派/);
      assert.doesNotMatch(page, /user:password/);
    }
  });
});
