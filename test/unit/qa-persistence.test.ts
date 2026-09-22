import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHINA_CALENDAR } from "../../src/reporting/calendar.js";
import { InMemoryQaReportRepository } from "../../src/reporting/repository.js";
import { processQaReport, QaReportService } from "../../src/reporting/service.js";
import { ZentaoClient } from "../../src/reporting/zentao.js";
import { qaAt, qaBug, qaClient, qaData, qaJob, qaSettings } from "../helpers/qa-snapshot-fixture.js";

describe("QA snapshot persistence and delivery recovery", () => {
  it("does not save previews, saves weekends, and compares Monday to Sunday", async () => {
    let now = qaAt("2026-09-12");
    let data = qaData();
    const repo = new InMemoryQaReportRepository();
    const service = new QaReportService(qaSettings, qaClient(() => data), () => now, undefined, repo);
    await service.collect(true);
    assert.deepEqual(await repo.list(service.scope), []);
    for (const date of ["2026-09-12", "2026-09-13"]) {
      now = qaAt(date);
      assert.equal(await processQaReport(qaJob(date), service, CHINA_CALENDAR, async () => assert.fail("weekend delivery"), () => now), "snapshot-saved");
    }
    data = qaData([qaBug(1, { status: "resolved", resolution: "fixed" })]);
    now = qaAt("2026-09-14");
    await processQaReport(qaJob("2026-09-14"), service, CHINA_CALENDAR, async event => {
      assert.equal(event.type, "qa_web_digest");
      assert.equal(event.payload.comparison?.date, "2026-09-13");
      assert.equal(event.payload.backlog?.total, 1);
      assert.equal(event.payload.backlog?.closed, 0);
    }, () => now);
    assert.equal((await repo.list(service.scope)).length, 3);
    assert.equal((await repo.previousReport(service.scope, "2026-09-15"))?.date, "2026-09-14");
  });

  it("survives enqueue and job-save failures without recollection or repeated AI after restart", async () => {
    const repo = new InMemoryQaReportRepository();
    let collections = 0, ai = 0;
    const client = qaClient(() => qaData());
    client.products = async () => { collections++; return qaData().map(group => group.product); };
    const service = () => new QaReportService(qaSettings, client, () => qaAt(), async digest => {
      ai++;
      return { ...digest, aiSummary: { status: "unavailable", reason: "timeout", promptVersion: "qaDigest-v3" } };
    }, repo);
    const original = service();
    await assert.rejects(processQaReport({ ...qaJob(), save: async () => { throw new Error("job write failed"); } }, original,
      CHINA_CALENDAR, async () => assert.fail("must not publish yet"), () => qaAt()), /job write/);
    assert.equal((await repo.get(original.scope, "2026-09-22"))?.event?.payload.aiSummary?.status, "unavailable");
    await assert.rejects(processQaReport(qaJob(), service(), CHINA_CALENDAR, async () => { throw new Error("enqueue failed"); }, () => qaAt()), /enqueue/);
    assert.equal((await repo.get(original.scope, "2026-09-22"))?.queuedAt, undefined);
    assert.equal(await processQaReport(qaJob(), service(), CHINA_CALENDAR, async () => {}, () => qaAt()), "queued");
    assert.equal(await processQaReport(qaJob(), service(), CHINA_CALENDAR, async () => assert.fail("duplicate"), () => qaAt()), "already-queued");
    assert.equal(collections, 1);
    assert.equal(ai, 1);
    const tomorrow = new QaReportService(qaSettings, client, () => qaAt("2026-09-23"), undefined, repo);
    assert.equal((await tomorrow.collect()).comparison?.date, "2026-09-22");
  });

  it("retains a complete snapshot even if workday calendar retrieval fails", async () => {
    const repo = new InMemoryQaReportRepository();
    const service = new QaReportService(qaSettings, qaClient(() => qaData()), () => qaAt(), undefined, repo);
    await assert.rejects(processQaReport(qaJob(), service, { forYear: async () => { throw new Error("calendar unavailable"); } },
      async () => assert.fail("must not notify"), () => qaAt()), /calendar/);
    assert.equal((await repo.get(service.scope, "2026-09-22"))?.data[0]?.bugs.length, 1);
    assert.equal((await repo.get(service.scope, "2026-09-22"))?.event, undefined);
  });

  it("does not advance the baseline for partial pagination or unavailable people", async () => {
    for (const failUsers of [false, true]) {
      const repo = new InMemoryQaReportRepository();
      const client = new ZentaoClient(qaSettings, async input => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/products")) return Response.json({ status: "success", products: [{ id: 12, name: "ERPQ7" }, { id: 14, name: "Q8" }] });
        if (url.pathname.endsWith("/users") || (!failUsers && url.searchParams.get("pageID") === "2")) return new Response("private error", { status: 500 });
        return Response.json({ status: "success", pager: { pageTotal: failUsers ? 1 : 2 }, bugs: url.pathname.includes("/14/") ? [] : [
          { id: 1, product: 12, title: "问题", assignedTo: "tester", status: "active", pri: 2, openedDate: "2026-09-01 09:00:00" }] });
      });
      const service = new QaReportService(qaSettings, client, () => qaAt(), undefined, repo);
      await assert.rejects(service.collect(false, "2026-09-22"), /ZenTao/);
      assert.equal(await repo.baseline(service.scope), undefined);
      assert.deepEqual(await repo.list(service.scope), []);
    }
  });

  it("resolves exact user accounts and retains unknown accounts without guessing names", async () => {
    const client = new ZentaoClient(qaSettings, async () => Response.json({ status: "success", users: [
      { id: 1, account: "tester", realname: "测试甲" }, { id: 2, account: "tester2", realname: "测试乙" }] }));
    const bugs = [qaBug(1, { owner: "tester" }), qaBug(2, { owner: "tester3", ownerAccount: "tester3" }), qaBug(3, { owner: "" })];
    await client.resolveOwners(bugs);
    assert.deepEqual(bugs.map(bug => bug.owner), ["测试甲", "tester3", ""]);
    assert.deepEqual(bugs.map(bug => bug.ownerAccount), ["tester", "tester3", "tester"]);
  });

  it("rejects empty intermediate pages and excludes collections that finish after the window", async () => {
    const client = new ZentaoClient(qaSettings, async () => Response.json({ status: "success", pager: { pageTotal: 2 }, bugs: [] }));
    await assert.rejects(client.bugs(12), /Incomplete/);
    const repo = new InMemoryQaReportRepository();
    let time = qaAt();
    const lateClient = qaClient(() => { time = new Date("2026-09-22T19:31:00+08:00"); return qaData(); });
    const service = new QaReportService(qaSettings, lateClient, () => time, undefined, repo);
    assert.equal(await processQaReport(qaJob(), service, CHINA_CALENDAR, async () => assert.fail("late delivery"), () => time), "outside-delivery-window");
    assert.deepEqual(await repo.list(service.scope), []);
  });

  it("does not notify on a holiday collection failure or while the profile is already being processed", async () => {
    const service = new QaReportService(qaSettings);
    service.collect = async () => { throw new Error("unavailable"); };
    assert.equal(await processQaReport({ ...qaJob("2026-09-12"), attemptsMade: 2 }, service, CHINA_CALENDAR,
      async () => assert.fail("holiday failure notice"), () => qaAt("2026-09-12")), "collection-failed");
    await service.repository.exclusive(service.scope, async () => {
      assert.equal(await processQaReport(qaJob(), service, CHINA_CALENDAR, async () => {}, () => qaAt()), "busy");
    });
  });
});
