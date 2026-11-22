import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { loadWeeklyReportConfig } from "../../src/weekly-report/config.js";
import { decryptConnectionUrl, encryptConnectionUrl, validateConnectionUrl } from "../../src/weekly-report/crypto.js";
import { parseWeeklyIssue, type WeeklyReportTable } from "../../src/weekly-report/source.js";
import { WeeklyReportSource } from "../../src/weekly-report/source.js";
import type { DingTalkTableMcp } from "../../src/task-sync/mcp.js";
import { InMemoryWeeklyReportRepository } from "../../src/weekly-report/repository.js";
import { buildWeeklyReportItems, deduplicateWeeklyReportItems, normalizeProgress, progressForSummary, sanitizeNextWeekPlans, splitNextWeekPlans, WEEKLY_REPORT_AUTO_APPLY_HOUR, WEEKLY_REPORT_MCP_CHECK_HOUR, WeeklyReportService, weeklyReportDueAt } from "../../src/weekly-report/service.js";
import { CHINA_CALENDAR } from "../../src/reporting/calendar.js";
import { nextWorkWeekLastDay } from "../../src/weekly-report/period.js";

const key = randomBytes(32);
const config = { enabled: true, encryptionKey: key };
const table = (name: string): WeeklyReportTable => ({ name, baseId: "base", tableId: name, fields: new Map() });

describe("weekly report configuration and periods", () => {
  it("never generates a replacement preview when an explicit frozen run is missing", async () => {
    let modelCalls = 0;
    const service = new WeeklyReportService(config, new InMemoryWeeklyReportRepository(), async () => { modelCalls++; throw new Error("must not call AI"); }, async () => undefined);
    await assert.rejects(service.apply("11111111-1111-4111-8111-111111111111", "missing-run"), /run was not found/);
    assert.equal(modelCalls, 0);
  });
  it("checks at 14:00 and writes back at 16:30 Shanghai time on the last workday", () => {
    assert.equal(WEEKLY_REPORT_MCP_CHECK_HOUR, 14);
    assert.equal(WEEKLY_REPORT_AUTO_APPLY_HOUR, 16);
    assert.equal(new Date(weeklyReportDueAt("2026-11-13")).toISOString(), "2026-11-13T08:30:00.000Z");
  });

  it("encrypts a connection URL and never returns it from configuration", async () => {
    const repository = new InMemoryWeeklyReportRepository();
    const service = new WeeklyReportService(config, repository, async () => ({ text: "", model: "test", apiStyle: "responses" as const }), async () => undefined);
    const result = await service.configure({ name: "王城", url: "https://mcp-gw.dingtalk.com/server/test?key=private-key", group: "AI组", position: "AI测试" });
    assert.deepEqual(Object.keys(result).sort(), ["group", "id", "name", "position", "updatedAt"]);
    const saved = await repository.getConnection(result.id);
    assert(saved);
    assert.doesNotMatch(saved!.encryptedUrl, /private-key|mcp-gw/);
    assert.equal(decryptConnectionUrl(saved!.encryptedUrl, config), "https://mcp-gw.dingtalk.com/server/test?key=private-key");
  });

  it("keeps one encrypted connection per name when a person saves again", async () => {
    const repository = new InMemoryWeeklyReportRepository();
    const service = new WeeklyReportService(config, repository, async () => ({ text: "", model: "test", apiStyle: "responses" as const }), async () => undefined);
    const first = await service.configure({ name: "陈仕奇", url: "https://mcp-gw.dingtalk.com/server/one?key=one", group: "AI组", position: "AI测试" });
    const second = await service.configure({ name: "陈仕奇", url: "https://mcp-gw.dingtalk.com/server/two?key=two", group: "AI组", position: "AI测试" });
    assert.equal(second.id, first.id);
    assert.deepEqual((await repository.listConnections()).map(value => value.name), ["陈仕奇"]);
    assert.match(decryptConnectionUrl((await repository.getConnection(second.id))!.encryptedUrl, config), /server\/two/);
  });

  it("returns a safe profile without the encrypted MCP URL", async () => {
    const repository = new InMemoryWeeklyReportRepository();
    const service = new WeeklyReportService(config, repository, async () => ({ text: "", model: "test", apiStyle: "responses" as const }), async () => undefined);
    const configured = await service.configure({ name: "资料人", url: "https://mcp-gw.dingtalk.com/server/profile?key=private-key", group: "Web组", position: "Web测试" });
    assert.deepEqual(await service.profile(configured.id), configured);
    assert.equal("encryptedUrl" in await service.profile(configured.id), false);
  });

  it("requires a DingTalk HTTPS gateway URL", () => {
    assert.throws(() => validateConnectionUrl("https://example.test/server?key=private-key"));
    assert.throws(() => validateConnectionUrl("https://mcp-gw.dingtalk.com/server/test"));
    assert.equal(validateConnectionUrl("https://mcp-gw.dingtalk.com/server/test?key=private-key"),
      "https://mcp-gw.dingtalk.com/server/test?key=private-key");
  });

  it("selects report dates from table names and omits holidays", () => {
    const current = parseWeeklyIssue(table("10.09-10.11"), 2026, CHINA_CALENDAR);
    assert.deepEqual(current?.workdays, ["2026-10-09", "2026-10-10"]);
    const previous = parseWeeklyIssue(table("9.20-9.24"), 2026, CHINA_CALENDAR);
    assert.deepEqual(previous?.workdays, ["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24"]);
    assert.equal(parseWeeklyIssue(table("9.22-9.26"), 2025, CHINA_CALENDAR), undefined);
  });

  it("does not enable the module without the explicit feature flag", () => {
    assert.equal(loadWeeklyReportConfig({ WEEKLY_REPORT_ENCRYPTION_KEY: key.toString("base64") }), undefined);
    assert.throws(() => loadWeeklyReportConfig({ WEEKLY_REPORT_ENABLED: "true" }), /ENCRYPTION_KEY/);
  });

  it("configures the optional MCP failure connector only with a directory MCP", () => {
    const values = { WEEKLY_REPORT_ENABLED: "true", WEEKLY_REPORT_ENCRYPTION_KEY: key.toString("base64"),
      WEEKLY_REPORT_NOTIFY_WEBHOOK_URL: "https://connector.dingtalk.com/webhook/flow/weekreport",
      DINGTALK_CONTACT_MCP_URL: "https://mcp-gw.dingtalk.com/server/contact?key=private" };
    const loaded = loadWeeklyReportConfig(values)!;
    assert.equal(loaded.notificationWebhookUrl, values.WEEKLY_REPORT_NOTIFY_WEBHOOK_URL);
    assert.equal(loaded.contactMcpUrl, values.DINGTALK_CONTACT_MCP_URL);
    assert.throws(() => loadWeeklyReportConfig({ ...values, DINGTALK_CONTACT_MCP_URL: "" }), /requires DINGTALK_CONTACT_MCP_URL/);
    assert.throws(() => loadWeeklyReportConfig({ ...values, WEEKLY_REPORT_NOTIFY_WEBHOOK_URL: "https://evil.example/flow" }), /WEEKLY_REPORT_NOTIFY_WEBHOOK_URL/);
  });
});

it("does not query MCP before the 14:00 checkpoint", async () => {
  const repository = new InMemoryWeeklyReportRepository();
  const service = new WeeklyReportService(config, repository, async () => ({ text: "", model: "test", apiStyle: "responses" as const }),
    async () => undefined, 768, () => new Date("2026-11-13T05:00:00.000Z"));
  const configured = await service.configure({ name: "定时检查人", url: "https://mcp-gw.dingtalk.com/server/person?key=private-key",
    group: "AI组", position: "AI测试" });
  const calls: Array<{ method: string; url: string }> = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const method = String(init?.method ?? "GET");
    const url = String(input);
    calls.push({ method, url });
    if (method === "DELETE" || method === "POST" && !init?.body) return new Response(null, { status: 200 });
    const body = JSON.parse(String(init?.body));
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } }, { headers: { "Mcp-Session-Id": "test-session" } });
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    const name = body.params?.name;
    const reportTables = [{ tableId: "previous-report", tableName: "11.02-11.06" }, { tableId: "report-table", tableName: "11.09-11.13" }];
    const fields = ["姓名", "组别", "职位", "本周工作内容", "进度", "下周工作计划"]
      .map((field, index) => ({ fieldName: field, fieldId: `field-${index}` }));
    const data = name === "search_bases"
      ? { bases: [{ baseId: "report-base", baseName: "智能信息化部 周报汇总" }] }
      : name === "get_base"
        ? { tables: reportTables }
        : { tables: reportTables.map(table => ({ ...table, fields })) };
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { status: "success", data } } });
  }) as typeof fetch;
  try {
    const result = await service.autoApply(configured.id);
    assert.equal(result.status, "not_due");
    assert.equal(result.dueAt, "2026-11-13T08:30:00.000Z");
    assert.equal(calls.length, 0);
  } finally { globalThis.fetch = previousFetch; }
});

describe("weekly report table discovery", () => {
  it("splits next-week plans across report rows", () => {
    const items = buildWeeklyReportItems([
      { content: "工作一", progress: "已完成" },
      { content: "工作二", progress: "测试中" },
      { content: "工作三", progress: "待处理" },
    ], [], "计划一；计划二", "2026-10-16");
    assert.deepEqual(items.map(item => item.nextWeek),
      ["", "计划一", "计划二"]);
    assert.deepEqual(items.map(item => item.planDueDate), ["", "2026-10-16", "2026-10-16"]);
    assert.deepEqual(items.map(item => item.progress), ["100%", "进行中", "进行中"]);
    const longTerm = buildWeeklyReportItems([], [{ content: "长期工作", progress: "60%" }], "下周统一计划", "2026-10-16");
    assert.equal(longTerm[0]?.nextWeek, "下周统一计划");
    assert.equal(longTerm[0]?.progress, "进行中");
    assert.deepEqual(splitNextWeekPlans("计划一; 计划二；计划三"), ["计划一", "计划二", "计划三"]);
  });

  it("omits next-week plans when every current item is complete", () => {
    const items = buildWeeklyReportItems([
      { content: "已完成工作一", progress: "100%" },
      { content: "已完成工作二", progress: "1.00" },
    ], [], "下周计划一；下周计划二", "2026-10-16");
    assert.deepEqual(items.map(item => item.progress), ["100%", "100%"]);
    assert.deepEqual(items.map(item => item.nextWeek), ["", ""]);
  });

  it("deduplicates normalized current-week content before assigning plans", () => {
    const items = buildWeeklyReportItems([
      { content: "回归禅道873 ：VC订单自动移库配货BUG", progress: "100%" },
      { content: "回归禅道873: VC订单自动移库配货BUG。", progress: "进行中" },
      { content: "完善VC订单自动移库配货思维导图", progress: "进行中" },
    ], [], "继续回归相关BUG；完善思维导图", "2026-11-06");
    assert.deepEqual(items.map(item => ({ content: item.content, progress: item.progress })), [
      { content: "回归禅道873 ：VC订单自动移库配货BUG", progress: "进行中" },
      { content: "完善VC订单自动移库配货思维导图", progress: "进行中" },
    ]);
    assert.deepEqual(items.map(item => item.nextWeek), ["继续回归相关BUG", "完善思维导图"]);
    assert.deepEqual(items.map(item => item.planDueDate), ["2026-11-06", "2026-11-06"]);
  });

  it("deduplicates saved previews and redistributes their existing plans before writeback", () => {
    const items = deduplicateWeeklyReportItems([
      { content: "测试FBA移库功能", progress: "进行中", nextWeek: "继续回归FBA移库", planDueDate: "2026-11-06", longTerm: false },
      { content: "完善思维导图", progress: "进行中", nextWeek: "完善思维导图", planDueDate: "2026-11-06", longTerm: false },
      { content: "测试FBA移库功能", progress: "进行中", nextWeek: "提交并跟进BUG", planDueDate: "2026-11-06", longTerm: false },
      { content: "回归相关BUG", progress: "进行中", nextWeek: "", planDueDate: "", longTerm: false },
    ]);
    assert.deepEqual(items.map(item => item.content), ["测试FBA移库功能", "完善思维导图", "回归相关BUG"]);
    assert.deepEqual(items.map(item => item.nextWeek), ["继续回归FBA移库", "完善思维导图", "提交并跟进BUG"]);
  });

  it("keeps only plan actions in next-week plans", () => {
    assert.equal(sanitizeNextWeekPlans("完成联调验收，负责人待定，10月16日交付；推进脚本优化，周五前完成"),
      "完成联调验收；推进脚本优化");
  });

  it("derives summary progress from the referenced task-management records", () => {
    const inputs = [
      { ref: "1", text: "已交付任务", progress: "已完成" },
      { ref: "2", text: "联调任务", progress: "联调中" },
      { ref: "3", text: "未维护状态的任务", progress: "" },
    ];
    assert.equal(progressForSummary(["1"], inputs), "100%");
    assert.equal(progressForSummary(["1", "2"], inputs), "进行中");
    assert.equal(progressForSummary(["1", "3"], inputs), "进行中");
    assert.equal(normalizeProgress("1.00"), "100%");
    assert.equal(normalizeProgress("100%"), "100%");
    assert.equal(normalizeProgress(""), "进行中");
  });

  it("uses the last workday of the next natural week for the default plan date", () => {
    assert.equal(nextWorkWeekLastDay("2026-10-10", CHINA_CALENDAR), "2026-10-16");
  });

  it("uses the new Base/Table APIs, selects the current month, and resolves user fields", async () => {
    const taskFields = [
      { fieldName: "日期", fieldId: "date" }, { fieldName: "任务内容", fieldId: "content" },
      { fieldName: "人员", fieldId: "person" }, { fieldName: "进度", fieldId: "progress" },
      { fieldName: "任务类型", fieldId: "type" },
    ];
    const fake = {
      async searchBases() { return { bases: [{ baseId: "task-base", baseName: "任务管理" }] }; },
      async listBases() { throw new Error("list_bases should not be needed"); },
      async getBase() { return { tables: [{ tableId: "old", tableName: "2026-09" }, { tableId: "current", tableName: "2026-10" }] }; },
      async getTables() { return { tables: [{ tableId: "current", tableName: "2026-10", fields: taskFields }] }; },
      async queryRecords() { return { records: [{ recordId: "record", cells: { date: "2026-10-09", content: "完成测试", person: [{ userId: "user-1", corpId: "corp" }], progress: "100%", type: "普通" } }] }; },
      async searchPeople() { return { candidates: [{ person: { userId: "user-1", corpId: "corp" }, name: "陈仕奇" }] }; },
    } as unknown as DingTalkTableMcp;
    const source = new WeeklyReportSource(fake);
    const table = await source.discover("任务管理", "2026-10-09");
    const records = await source.records(table);
    const tasks = await source.tasks(table, records);
    assert.equal(table.tableId, "current");
    assert.deepEqual([...table.fields.entries()], taskFields.map(field => [field.fieldName, field.fieldId]));
    assert.deepEqual(tasks.map(task => ({ date: task.date, person: task.person, content: task.content, progress: task.progress })),
      [{ date: "2026-10-09", person: "陈仕奇", content: "完成测试", progress: "100%" }]);
    const report = { baseId: "report-base", tableId: "report-table", name: "10.09-10.11", fields: new Map([["父记录", "parent"]]) };
    assert.equal(WeeklyReportSource.recordParent(report, { cells: { parent: { linkedRecordIds: ["root"] } } }), "root");
  });

  it("loads every task month covered by the report periods", async () => {
    const taskFields = [
      { fieldName: "日期", fieldId: "date" }, { fieldName: "任务内容", fieldId: "content" },
      { fieldName: "人员", fieldId: "person" }, { fieldName: "进度", fieldId: "progress" },
      { fieldName: "任务类型", fieldId: "type" },
    ];
    const queried: string[] = [];
    const fake = {
      async searchBases() { return { bases: [{ baseId: "task-base", baseName: "任务管理" }] }; },
      async getBase() { return { tables: [{ tableId: "sep", tableName: "2026-09" }, { tableId: "oct", tableName: "2026-10" }] }; },
      async getTables(_baseId: string, tableIds?: string[]) {
        return { tables: (tableIds ?? []).map(tableId => ({ tableId, tableName: tableId === "sep" ? "2026-09" : "2026-10", fields: taskFields })) };
      },
      async queryRecords(args: { tableId: string }) {
        queried.push(args.tableId);
        const date = args.tableId === "sep" ? "2026-09-29" : "2026-10-09";
        return { records: [{ recordId: args.tableId, cells: { date, content: args.tableId, person: [{ userId: "user-1", corpId: "corp" }], progress: "1", type: "普通" } }] };
      },
      async searchPeople() { return { candidates: [{ person: { userId: "user-1", corpId: "corp" }, name: "陈仕奇" }] }; },
    } as unknown as DingTalkTableMcp;
    const tasks = await new WeeklyReportSource(fake).tasksForDates("任务管理", ["2026-09-29", "2026-10-09"]);
    assert.deepEqual(queried.sort(), ["oct", "sep"]);
    assert.deepEqual(tasks.map(task => ({ date: task.date, person: task.person, content: task.content })), [
      { date: "2026-09-29", person: "陈仕奇", content: "sep" },
      { date: "2026-10-09", person: "陈仕奇", content: "oct" },
    ]);
  });

  it("uses the dedicated AI Table child-record tool for the report hierarchy", async () => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fake = { async writeRecords(tool: string, args: Record<string, unknown>) { calls.push({ tool, args }); return {}; } } as unknown as DingTalkTableMcp;
    const source = new WeeklyReportSource(fake);
    const report = { baseId: "base", tableId: "table", name: "9.20-9.24", fields: new Map([[
      "姓名", "name"], ["组别", "group"], ["职位", "position"], ["本周工作内容", "content"], ["进度", "progress"], ["下周工作计划", "next"]]) };
    await source.write(report, undefined, { name: "陈仕奇", content: "测试" });
    await source.write(report, undefined, { name: "陈仕奇", content: "子项" }, "root-record");
    await source.write(report, "existing-record", { content: "更新" }, "root-record");
    assert.equal(calls[0]?.tool, "create_records");
    assert.equal(calls[1]?.tool, "create_sub_records");
    assert.equal((calls[1]?.args.parentRecordId), "root-record");
    assert.equal(calls[2]?.tool, "update_records");
    assert.deepEqual(Object.keys((calls[1]?.args.records as Array<{ cells: Record<string, unknown> }>)[0]!.cells), ["name", "content"]);
  });
});
