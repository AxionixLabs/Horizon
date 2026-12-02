import assert from "node:assert/strict";
import { it } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { overtimeXlsx } from "../../frontend/features/overtime/export.js";
import type { OvertimeRecord } from "../../src/overtime/types.js";

const record: OvertimeRecord = { id: "export", personId: "user", person: "测试人员", date: "2026-12-01", content: "=SUM(1,2)", outcome: '中文 & <验证> "产物"\n第二行 🌙', periods: [{ start: "18:15", end: "20:15", nextDay: false }], rest: 0, revision: 1, updatedAt: "" };
it("exports real Excel with numeric net hours, date formats, readable text and inert user input", () => {
  const archive = unzipSync(overtimeXlsx([record, { ...record, id: "draft", content: "", periods: [] }]));
  for (const name of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml", "xl/styles.xml"]) assert(archive[name], name);
  const sheet = strFromU8(archive["xl/worksheets/sheet1.xml"]!), styles = strFromU8(archive["xl/styles.xml"]!);
  assert.match(sheet, /<c r="F2" s="2"><v>1.5<\/v>/); assert.match(sheet, /<c r="F3" s="2"\/>/);
  assert(sheet.includes("=SUM(1,2)")); assert(!sheet.includes("<f>")); assert(!sheet.includes("<验证>"));
  assert(sheet.includes("中文 &amp; &lt;验证&gt; &quot;产物&quot;\n第二行 🌙"));
  assert(sheet.includes('state="frozen"')); assert(sheet.includes('<autoFilter ref="A1:G3"')); assert(styles.includes('formatCode="yyyy-mm-dd"'));
  assert(sheet.includes("待补充")); assert(sheet.includes("已填写"));
});
it("keeps full minute precision and valid Excel dates across the supported year boundaries", () => {
  const records = ["1900-01-01", "1900-02-28", "1900-03-01", "9999-12-31"].map(date => ({ ...record, date, periods: [{ start: "18:45", end: "19:46", nextDay: false }] }));
  const sheet = strFromU8(unzipSync(overtimeXlsx(records))["xl/worksheets/sheet1.xml"]!);
  for (const [index, value] of [1, 59, 61, 2958465].entries()) assert(sheet.includes(`<c r="A${index + 2}" s="3"><v>${value}</v></c>`));
  assert(sheet.includes(`<v>${61 / 60}</v>`));
});
