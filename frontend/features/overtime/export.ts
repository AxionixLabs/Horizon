import { strToU8, zipSync } from "fflate";
import type { OvertimeRecord } from "../../../src/overtime/types.js";
import { complete, timeResult } from "../../../src/overtime/model.js";

const headers = ["日期", "人员", "加班内容", "加班产物", "时段", "净加班小时", "状态"];
type ExportCell = string | number | null;

function recordRow(record: OvertimeRecord): ExportCell[] {
  const minutes = timeResult(record.periods, record.rest).minutes;
  return [record.date, record.person, record.content, record.outcome,
    record.periods.map(period => `${period.start}—${period.nextDay ? "次日 " : ""}${period.end}`).join("；"),
    minutes == null ? null : minutes / 60, complete(record) ? "已填写" : "待补充"];
}

const csvCell = (value: ExportCell) => {
  const text = typeof value === "number" ? value.toFixed(1) : value ?? "—";
  return `"${(/^\s*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"', '""')}"`;
};

export function overtimeCsv(records: readonly OvertimeRecord[]): string {
  return "\uFEFF" + [headers, ...records.map(recordRow)].map(row => row.map(csvCell).join(",")).join("\r\n");
}

const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const spreadsheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationshipNamespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const widths = [15, 14, 54, 54, 30, 16, 14];
const xmlEscapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const xmlText = (value: string) => value.replace(/_x[0-9a-f]{4}_/gi, match => `_x005F_${match}`)
  .replace(/[&<>"']/g, character => xmlEscapes[character]!)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, character => `_x${character.charCodeAt(0).toString(16).padStart(4, "0")}_`);

// Excel's 1900 date system includes a fictitious leap day, before 1900-03-01.
const excelDate = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000 + 25569 - (date < "1900-03-01" ? 1 : 0);
function sheetCell(reference: string, value: ExportCell, style: number): string {
  if (value == null) return `<c r="${reference}" s="${style}"/>`;
  if (typeof value === "number") return `<c r="${reference}" s="${style}"><v>${value}</v></c>`;
  // Inline strings keep all user-entered content inert, including leading =, + or @.
  return `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
}

function worksheet(records: readonly OvertimeRecord[]): string {
  const rows = [headers, ...records.map(recordRow)];
  const rowXml = rows.map((row, index) => {
    const cells = row.map((value, column) => sheetCell(`${String.fromCharCode(65 + column)}${index + 1}`,
      index && column === 0 ? excelDate(String(value)) : value, index === 0 ? 1 : column === 0 ? 3 : column === 5 ? 2 : 0)).join("");
    return `<row r="${index + 1}"${index === 0 ? ' ht="28" customHeight="1"' : ""}>${cells}</row>`;
  }).join("");
  return `${xmlHeader}<worksheet xmlns="${spreadsheetNamespace}">
    <dimension ref="A1:G${rows.length}"/>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="32"/>
    <cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>
    <sheetData>${rowXml}</sheetData><autoFilter ref="A1:G${rows.length}"/>
  </worksheet>`;
}

const styles = `${xmlHeader}<styleSheet xmlns="${spreadsheetNamespace}">
  <numFmts count="2"><numFmt numFmtId="164" formatCode="0.0"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts>
  <fonts count="2"><font><sz val="11"/><color rgb="FF20382F"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF365F51"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="2"><border/><border><left style="thin"><color rgb="FFB7C1BC"/></left><right style="thin"><color rgb="FFB7C1BC"/></right><top style="thin"><color rgb="FFB7C1BC"/></top><bottom style="thin"><color rgb="FFB7C1BC"/></bottom></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
  </cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export function overtimeXlsx(records: readonly OvertimeRecord[]): Uint8Array<ArrayBuffer> {
  if (records.length > 1048575) throw new Error("记录超过 Excel 单表上限，请缩小筛选范围后下载");
  const files: Record<string, string> = {
    "[Content_Types].xml": `${xmlHeader}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relationshipNamespace}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${xmlHeader}<workbook xmlns="${spreadsheetNamespace}" xmlns:r="${relationshipNamespace}"><sheets><sheet name="加班清单" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relationshipNamespace}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${relationshipNamespace}/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": worksheet(records),
    "xl/styles.xml": styles,
  };
  return new Uint8Array(zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])), { level: 6 }));
}
