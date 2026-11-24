import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { CHINA_CALENDAR } from "../../src/integrations/work-calendar.js";
import { lastWorkdayOfWeek, reportPeriods } from "../../src/weekly-report/period.js";
import { InMemoryWeeklyReportRepository } from "../../src/weekly-report/repository.js";
import { WeeklyReportService } from "../../src/weekly-report/service.js";

describe("weekly work calendar", () => {
  it("keeps a fixed natural week rather than rolling back five working days", () => {
    for (const date of ["2026-11-23", "2026-11-24", "2026-11-27", "2026-11-28"]) {
      const periods = reportPeriods(date, CHINA_CALENDAR);
      assert.deepEqual(periods.current, { start: "2026-11-23", end: "2026-11-27",
        workdays: ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"] });
      assert.equal(periods.previous.end, "2026-11-20");
    }
  });
  it("uses holidays and Saturday/Sunday make-up days and skips weeks without workdays", () => {
    assert.equal(lastWorkdayOfWeek("2026-09-21", CHINA_CALENDAR), "2026-09-24");
    assert.equal(lastWorkdayOfWeek("2026-10-09", CHINA_CALENDAR), "2026-10-10");
    assert.equal(lastWorkdayOfWeek("2026-09-18", CHINA_CALENDAR), "2026-09-20");
    assert.equal(lastWorkdayOfWeek("2026-02-16", CHINA_CALENDAR), undefined);
    const periods = reportPeriods("2026-02-24", CHINA_CALENDAR);
    assert.equal(periods.current.end, "2026-02-28");
    assert.equal(periods.previous.end, "2026-02-14");
    assert.throws(() => reportPeriods("invalid", CHINA_CALENDAR), /Invalid report date/);
  });
});

async function automation(now: string, reports: string[], run: (service: WeeklyReportService, id: string,
  repository: InMemoryWeeklyReportRepository, calls: string[]) => Promise<void>) {
  const repository = new InMemoryWeeklyReportRepository();
  const service = new WeeklyReportService({ enabled: true, encryptionKey: randomBytes(32) }, repository,
    async () => { throw new Error("AI must not be called by a check or an out-of-period job"); },
    async () => { throw new Error("notifications must not be sent"); }, 768, () => new Date(now));
  const profile = await service.configure({ name: "周报测试", group: "AI组", position: "AI测试",
    url: "https://mcp-gw.dingtalk.com/server/test?key=test-only" });
  const calls: string[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async (_input, init) => {
    if (init?.method === "DELETE") return new Response(null, { status: 200 });
    const body = JSON.parse(String(init?.body));
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id,
      result: { protocolVersion: "2025-03-26" } });
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    const name = body.params?.name;
    calls.push(name);
    const tables = reports.map((tableName, index) => ({ tableId: `report-${index}`, tableName }));
    const fields = ["姓名", "组别", "职位", "本周工作内容", "进度", "下周工作计划"]
      .map((fieldName, index) => ({ fieldName, fieldId: `field-${index}` }));
    const data = name === "search_bases" ? { bases: [{ baseId: "report-base", baseName: "智能信息化部 周报汇总" }] }
      : name === "get_base" ? { tables } : { tables: tables.map(table => ({ ...table, fields })) };
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { status: "success", data } } });
  }) as typeof fetch;
  try { await run(service, profile.id, repository, calls); }
  finally { globalThis.fetch = previousFetch; }
}

describe("weekly automation date boundary", () => {
  for (const now of ["2026-11-23T14:00:00+08:00", "2026-11-23T16:30:00+08:00", "2026-11-21T16:30:00+08:00"]) {
    it(`does not query MCP or write last week's report at ${now}`, async () => {
      await automation(now, ["11.9-11.13", "11.16-11.20"], async (service, id, _repository, calls) => {
        assert.equal((await service.autoApply(id)).status, "not_due");
        assert.deepEqual(calls, []);
      });
    });
  }
  it("rejects a stale report table on the proper weekly checkpoint", async () => {
    await automation("2026-11-27T16:30:00+08:00", ["11.9-11.13", "11.16-11.20"], async (service, id, repository) => {
      await assert.rejects(service.autoApply(id, "writeback_1630"), /does not match/);
      assert.equal(await repository.getMcpStage(id, "2026-11-27", "writeback_1630"), undefined);
      assert.equal(await repository.getLatestRun(id, "2026-11-16", "2026-11-20"), undefined);
    });
  });
  for (const [now, reports, end] of [
    ["2026-11-27T14:00:00+08:00", ["11.16-11.20", "11.23-11.27"], "2026-11-27"],
    ["2026-09-24T14:00:00+08:00", ["9.14-9.20", "9.21-9.24"], "2026-09-24"],
    ["2026-10-10T14:00:00+08:00", ["9.28-9.30", "10.8-10.11"], "2026-10-10"],
  ] as const) {
    it(`checks MCP on the actual last workday ${end}`, async () => {
      await automation(now, [...reports], async (service, id, repository) => {
        assert.equal((await service.autoApply(id, "check_14")).status, "checked");
        assert.equal((await repository.getMcpStage(id, end, "check_14"))?.status, "passed");
        assert.equal((await service.autoApply(id, "check_14")).status, "checked");
      });
    });
  }
});
