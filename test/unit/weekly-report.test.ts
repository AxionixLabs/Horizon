import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { loadWeeklyReportConfig } from "../../src/weekly-report/config.js";
import { decryptConnectionUrl, encryptConnectionUrl, validateConnectionUrl } from "../../src/weekly-report/crypto.js";
import { parseWeeklyIssue, type WeeklyReportTable } from "../../src/weekly-report/source.js";
import { InMemoryWeeklyReportRepository } from "../../src/weekly-report/repository.js";
import { WeeklyReportService } from "../../src/weekly-report/service.js";
import { CHINA_CALENDAR } from "../../src/reporting/calendar.js";

const key = randomBytes(32);
const config = { enabled: true, encryptionKey: key };
const table = (name: string): WeeklyReportTable => ({ name, baseId: "base", tableId: name, fields: new Map() });

describe("weekly report configuration and periods", () => {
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
});
