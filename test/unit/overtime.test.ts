import assert from "node:assert/strict";
import { it } from "node:test";
import { periodFromDuration, timeResult, minimumDurationError, monthCalendar, validDate, summarize } from "../../src/overtime/model.js";
import { overtimeCsv } from "../../frontend/features/overtime/export.js";
import { rolePermissions, GROUP_PERMISSION_KEYS } from "../../src/security/types.js";
import { moduleDestination, moduleEntries, visibleModules } from "../../frontend/app/module-navigation.js";
import type { OvertimeRecord } from "../../src/overtime/types.js";

it("deducts only the actual break overlap and keeps quick durations exact, including overnight", () => {
  for (const start of ["00:00", "17:45", "18:15", "18:30", "18:45", "23:30"]) for (const duration of [60, 90, 120, 150, 180, 210]) {
    const period = periodFromDuration(start, duration); assert(period); assert.equal(timeResult([period]).minutes, duration);
  }
  for (const [start, end, minutes] of [["18:00", "19:00", 30], ["18:30", "19:45", 60], ["18:15", "19:44", 59]] as const) {
    const result = timeResult([{ start, end, nextDay: false }]); assert.equal(result.minutes, minutes); assert.equal(Boolean(minimumDurationError(result.minutes)), minutes < 60);
  }
  assert.match(timeResult([{ start: "18:45", end: "", nextDay: false }]).error!, /补全/);
  assert.match(timeResult([{ start: "18:45", end: "20:45", nextDay: true }]).error!, /24/);
  assert.equal(validDate("1900-02-29"), false); assert.equal(validDate("2000-02-29"), true);
  assert.equal(monthCalendar(2028, 2).filter(Boolean).length, 29); assert.equal(monthCalendar(9999, 12).length, 42);
});
it("exports the same net hours without spreadsheet formulas, and leaves drafts out of totals", () => {
  const record: OvertimeRecord = { id: "a", personId: "user", person: "同名人员", date: "2026-12-01", content: "=CMD(1)", outcome: '产物,"完成"\n下一行', periods: [{ start: "18:15", end: "20:15", nextDay: false }], rest: 0, revision: 1, updatedAt: "" };
  assert.equal(summarize([record, { ...record, content: "" }]).minutes, 90);
  const csv = overtimeCsv([record]); assert(csv.startsWith("\uFEFF")); assert(csv.includes("'=CMD(1)")); assert(csv.includes('"1.5"')); assert(csv.includes('""完成""'));
});
it("exposes only one additive overtime grant and locks ungranted navigation", () => {
  assert(GROUP_PERMISSION_KEYS.includes("overtime:read"));
  for (const role of ["member", "admin"]) {
    const permissions = rolePermissions([role]); assert.equal(moduleDestination("overtime", permissions), undefined);
    assert(visibleModules(permissions).find(module => module.id === "overtime"));
    const entries = moduleEntries(permissions);
    assert.equal(entries.find(entry => entry.id === "overtime")?.available, false);
    assert.equal(entries.findIndex(entry => entry.id === "overtime"), entries.findIndex(entry => entry.id === "assets") - 1);
    assert.equal(moduleDestination("overtime", [...permissions, "overtime:read"]), "#overtime");
    assert.equal(moduleEntries([...permissions, "overtime:read"]).find(entry => entry.id === "overtime")?.available, true);
    assert.equal(permissions.includes("overtime:read"), false);
  }
  assert.equal(moduleDestination("overtime", rolePermissions(["super_admin"])), "#overtime");
});
