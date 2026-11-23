import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { CHINA_CALENDAR, isWorkday, loadCalendar, shanghaiDateTime } from "../../src/reporting/calendar.js";
import { buildDigest } from "../../src/reporting/digest.js";
import { formatQaDigest } from "../../src/reporting/formatter.js";
import { QaReportService, processQaReport, type QaReportJob } from "../../src/reporting/service.js";
import { ZentaoClient, zentaoTime, type ZentaoBug } from "../../src/reporting/zentao.js";
import type { QaReportConfig } from "../../src/reporting/config.js";

const current = new Date("2026-09-18T09:30:00Z");
const settings: QaReportConfig = { enabled: true, baseUrl: "http://zentao.test/zentao/", token: "test-token",
  products: ["Studio", "NCC", "Neewer Home"] };

function bug(overrides: Partial<ZentaoBug> = {}): ZentaoBug {
  return { id: 1, product: 1, title: "蓝牙重连失败", priority: 2, status: "active", resolution: "", owner: "张三",
    openedAt: Date.parse("2026-09-18T01:00:00Z"), ...overrides };
}

function job(date = "2026-09-18"): QaReportJob {
  return { scheduledAt: Date.parse(`${date}T17:30:00+08:00`), attemptsMade: 0, maxAttempts: 3,
    async save(event) { this.event = event; } };
}

describe("App QA workday digest", () => {
  it("uses Shanghai dates, skips every holiday and ordinary weekend, and includes adjusted workdays", async () => {
    assert.equal(shanghaiDateTime(new Date("2026-09-17T16:00:00Z")), "2026-09-18T00:00:00");
    for (const date of CHINA_CALENDAR.holidays) assert.equal(isWorkday(date), false, date);
    for (const date of CHINA_CALENDAR.workdays) assert.equal(isWorkday(date), true, date);
    assert.equal(isWorkday("2026-09-19"), false);
    assert.equal(isWorkday("2026-09-18"), true);
    assert.throws(() => isWorkday("2027-01-04"), /does not cover 2027/);
    assert.throws(() => isWorkday("2026-02-30"), /Invalid/);
    assert.throws(() => isWorkday("bad"), /Invalid/);
    assert.equal(await loadCalendar(), CHINA_CALENDAR);
  });

  it("loads a maintained calendar file and rejects conflicts or incomplete schemas", async () => {
    const directory = await mkdtemp(join(tmpdir(), "relayhub-calendar-"));
    const path = join(directory, "calendar.json");
    try {
      await writeFile(path, JSON.stringify({ years: [2027], holidays: ["2027-01-01"], workdays: [] }));
      const calendar = await loadCalendar(path);
      assert.equal(isWorkday("2027-01-01", calendar), false);
      assert.equal(isWorkday("2027-01-04", calendar), true);
      for (const value of [null, {}, { years: [], holidays: [], workdays: [] },
        { years: [2026], holidays: [123], workdays: [] },
        { years: [2026], holidays: ["2026-01-01"], workdays: ["2026-01-01"] }]) {
        await writeFile(path, JSON.stringify(value));
        await assert.rejects(loadCalendar(path), /Invalid|Conflicting/);
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it("counts the complete data before selecting three focus issues, across three products", () => {
    const data = [
      { product: { id: 1, name: "Studio" }, bugs: [bug({ id: 1, priority: 1 }), bug({ id: 2, owner: "" }),
        bug({ id: 3, openedAt: Date.parse("2026-09-01T00:00:00Z") }),
        bug({ id: 4, status: "resolved", resolution: "fixed", resolvedAt: current.getTime() }),
        bug({ id: 5, status: "resolved", resolution: "duplicate", resolvedAt: current.getTime() }),
        bug({ id: 6, status: "closed", resolvedAt: current.getTime(), closedAt: current.getTime() }),
        bug({ id: 7, status: "closed", openedAt: Date.parse("2026-09-17T15:59:59Z") }),
        bug({ id: 8, status: "closed", openedAt: Date.parse("2026-09-17T16:00:00Z") })] },
      { product: { id: 2, name: "NCC" }, bugs: [bug({ id: 9, product: 2, priority: 1 })] },
      { product: { id: 3, name: "Neewer Home" }, bugs: [] },
    ];
    const digest = buildDigest(data, settings.baseUrl, current);
    assert.deepEqual(digest.products.map(({ active, regression, opened, resolved, closed }) =>
      ({ active, regression, opened, resolved, closed })), [
      { active: 3, regression: 1, opened: 6, resolved: 3, closed: 1 },
      { active: 1, regression: 0, opened: 1, resolved: 0, closed: 0 },
      { active: 0, regression: 0, opened: 0, resolved: 0, closed: 0 },
    ]);
    assert.deepEqual(digest.highlights.map((item) => item.id), [1, 9, 2]);
    const message = formatQaDigest(digest);
    assert.equal(message.atAll, true);
    assert.equal(message.expiresAt, "2026-09-18T11:30:00.000Z");
    assert.equal(message.markdown.match(/^\*\*\[#/gm)?.length, 3);
    assert.match(message.markdown, /Neewer Control Center/);
    assert.match(message.markdown, /Neewer Home：无未关闭 BUG/);
    assert.match(message.markdown, /未指派/);
    assert.match(message.markdown, /\[#1\]\(http:\/\/zentao.test\/zentao\/bug-view-1.html\)/);
    assert(message.links?.some(link => link.url.endsWith("bug-view-1.html") && link.openIn === "browser"));
    assert.equal(digest.products[0]?.url, "http://zentao.test/zentao/bug-browse-1-all-all.html");
    assert.doesNotMatch(message.markdown, /\n---|今日新增.*解决/);
  });

  it("escapes source text, bounds long titles and labels age precisely without inventing priority", () => {
    const digest = buildDigest([{ product: { id: 1, name: "Studio" }, bugs: [bug({ priority: 0,
      title: "[注入](url)\n" + "超长标题".repeat(30), owner: "*张三*", openedAt: Date.parse("2026-09-01T00:00:00Z") })] }], settings.baseUrl, current);
    const message = formatQaDigest(digest);
    assert.match(message.markdown, /优先级未设置/);
    assert.match(message.markdown, /创建已 17 天/);
    assert.match(message.markdown, /\\\[注入\\\]/);
    assert.match(message.markdown, /…/);
    assert.match(message.markdown, /\\\*张三\\\*/);
    const empty = formatQaDigest(buildDigest([{ product: { id: 1, name: "Studio" }, bugs: [] }], settings.baseUrl, current));
    assert.doesNotMatch(empty.markdown, /重点关注/);
    assert.match(empty.markdown, /待修复 0/);
  });

  it("parses ZenTao wall-clock timestamps as Shanghai time and treats zero dates as absent", () => {
    assert.equal(zentaoTime("2026-09-18 17:30:00"), current.getTime());
    assert.equal(zentaoTime(current.toISOString()), current.getTime());
    assert.equal(zentaoTime("0000-00-00 00:00:00"), undefined);
    assert.equal(zentaoTime(null), undefined);
    assert.throws(() => zentaoTime("not a date"), /timestamp/);
    assert.throws(() => zentaoTime("2026-99-99T17:30:00Z"), /timestamp/);
    assert.throws(() => zentaoTime("2026-02-30 17:30:00"), /timestamp/);
  });

  it("collects all products, saves a stable event and reuses it when publication is retried", async () => {
    let collections = 0;
    const client = new ZentaoClient(settings);
    client.products = async () => [{ id: 1, name: "Studio" }, { id: 2, name: "NCC" }, { id: 3, name: "Neewer Home" }];
    client.bugs = async () => { collections++; return []; };
    const service = new QaReportService(settings, client, () => current);
    const item = job();
    await assert.rejects(processQaReport(item, service, CHINA_CALENDAR, async () => { throw new Error("Redis unavailable"); }, () => current), /Redis/);
    assert.equal(collections, 3);
    assert.equal(item.event?.type, "qa_digest");
    const id = item.event!.id;
    const result = await processQaReport(item, service, CHINA_CALENDAR, async (event) => assert.equal(event.id, id), () => current);
    assert.equal(result, "queued");
    assert.equal(collections, 3);
    assert.equal(service.event(item.event!.payload).id, id);
  });

  it("collects on holidays without delivery, skips stale jobs and sends on makeup Sundays", async () => {
    const service = new QaReportService(settings);
    let called = 0;
    let at = current;
    service.collect = async () => { called++; return buildDigest([], settings.baseUrl, at); };
    const publish = async () => {};
    for (const date of ["2026-09-19", "2026-09-25", "2026-10-01"]) {
      at = new Date(`${date}T17:30:00+08:00`);
      assert.equal(await processQaReport(job(date), service, CHINA_CALENDAR, publish, () => at), "snapshot-saved");
    }
    assert.equal(called, 3);
    for (const time of ["2026-09-18T09:29:59Z", "2026-09-18T11:30:00Z", "2026-09-19T09:30:00Z"]) {
      assert.equal(await processQaReport(job(), service, CHINA_CALENDAR, publish, () => new Date(time)), "outside-delivery-window");
    }
    at = new Date("2026-09-20T09:30:00Z");
    assert.equal(await processQaReport(job("2026-09-20"), service, CHINA_CALENDAR, publish, () => at), "queued");
    assert.equal(called, 4);
    await assert.rejects(processQaReport({ ...job(), scheduledAt: NaN }, service, CHINA_CALENDAR, publish), /scheduled time/);
  });

  it("retries collection then sends a failure notice instead of misleading zero counts", async () => {
    const service = new QaReportService(settings);
    service.collect = async () => { throw new Error("ZenTao HTTP 401"); };
    const item = job();
    await assert.rejects(processQaReport(item, service, CHINA_CALENDAR, async () => {}, () => current), /401/);
    assert.equal(item.event, undefined);
    item.attemptsMade = 2;
    const result = await processQaReport(item, service, CHINA_CALENDAR, async (event) => {
      const message = formatQaDigest(event.payload);
      assert.match(message.markdown, /汇总生成失败/);
      assert.doesNotMatch(message.markdown, /待修复|401|test-token/);
      assert.equal(message.atAll, true);
    }, () => current);
    assert.equal(result, "failure-notice-queued");
  });

  it("discards a collection that completes after the delivery window", async () => {
    const service = new QaReportService(settings);
    let time = current;
    service.collect = async () => { time = new Date("2026-09-18T11:30:00Z"); return buildDigest([], settings.baseUrl, time); };
    const result = await processQaReport(job(), service, CHINA_CALENDAR, async () => assert.fail("must not publish"), () => time);
    assert.equal(result, "outside-delivery-window");
  });

  it("collects evidence before requiring a valid calendar for delivery", async () => {
    const service = new QaReportService(settings);
    let collected = 0;
    const at = new Date("2027-01-04T09:30:00Z");
    service.collect = async () => { collected++; return buildDigest([], settings.baseUrl, at); };
    let published = false;
    const calendar = { async forYear(year: number) {
      assert.equal(year, 2027);
      if (!published) throw new Error("No published calendar");
      return { years: [2027], holidays: [], workdays: [] };
    } };
    await assert.rejects(processQaReport(job("2027-01-04"), service, calendar, async () => assert.fail("must not send"), () => at), /No published/);
    assert.equal(collected, 1);
    published = true;
    assert.equal(await processQaReport(job("2027-01-04"), service, calendar, async () => {}, () => at), "queued");
    assert.equal(collected, 2);
  });
});
