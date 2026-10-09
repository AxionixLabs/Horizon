import { DingTalkTableMcp, McpQueryError, object } from "../task-sync/mcp.js";
import { isWorkday, type WorkCalendar } from "../reporting/calendar.js";

export interface WeeklyReportTable {
  baseId: string;
  tableId: string;
  name: string;
  fields: Map<string, string>;
}

export interface WeeklyReportIssue {
  table: WeeklyReportTable;
  start: string;
  end: string;
  workdays: string[];
}

export interface WeeklyTask {
  id: string;
  date: string;
  content: string;
  person: string;
  progress: string;
  type: string;
}

interface Entity { id: string; name: string; qualifiedName: string; baseId: string; tableId: string; fields: Map<string, string> }

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join("、");
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    for (const key of ["name", "text", "value", "title", "label", "date", "startDate", "timestamp", "recordId", "id"]) {
      const result = text(item[key]);
      if (result) return result;
    }
  }
  return "";
}

function date(value: unknown): string {
  const match = text(value).match(/(20\d{2}-\d{2}-\d{2})/);
  return match?.[1] ?? "";
}

function shiftDate(value: string, days: number): string {
  return new Date(new Date(`${value}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Parse issue names such as 10.09-10.11, 9.20-9.24, or 260920-260924. */
export function parseWeeklyIssue(table: WeeklyReportTable, year: number, calendar: WorkCalendar): WeeklyReportIssue | undefined {
  if (!calendar.years.includes(year)) return undefined;
  const full = table.name.match(/(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\s*[-~至]\s*(20\d{2})[./-](\d{1,2})[./-](\d{1,2})/);
  const monthDay = table.name.match(/(?:^|[^\d])(\d{1,2})[./](\d{1,2})\s*[-~至]\s*(\d{1,2})[./](\d{1,2})(?:$|[^\d])/);
  let start: string;
  let end: string;
  if (full) {
    start = `${full[1]}-${full[2]!.padStart(2, "0")}-${full[3]!.padStart(2, "0")}`;
    end = `${full[4]}-${full[5]!.padStart(2, "0")}-${full[6]!.padStart(2, "0")}`;
  } else if (monthDay) {
    start = `${year}-${monthDay[1]!.padStart(2, "0")}-${monthDay[2]!.padStart(2, "0")}`;
    end = `${year}-${monthDay[3]!.padStart(2, "0")}-${monthDay[4]!.padStart(2, "0")}`;
  } else {
    const compact = table.name.match(/(20\d{2}|\d{2})(\d{2})(\d{2})\s*[-~至]\s*(20\d{2}|\d{2})(\d{2})(\d{2})/);
    if (!compact) return undefined;
    const startYear = compact[1]!.length === 2 ? `20${compact[1]}` : compact[1]!;
    const endYear = compact[4]!.length === 2 ? `20${compact[4]}` : compact[4]!;
    start = `${startYear}-${compact[2]}-${compact[3]}`;
    end = `${endYear}-${compact[5]}-${compact[6]}`;
  }
  if (!start.startsWith(`${year}-`) || !end.startsWith(`${year}-`) || end < start) return undefined;
  const workdays: string[] = [];
  for (let current = start, count = 0; current <= end && count < 32; current = shiftDate(current, 1), count++) {
    if (isWorkday(current, calendar)) workdays.push(current);
  }
  return workdays.length ? { table, start, end, workdays } : undefined;
}

function arrays(value: Record<string, unknown>): unknown[] {
  for (const key of ["entities", "items", "results", "tables", "records", "data"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function fieldMap(value: Record<string, unknown>): Map<string, string> {
  const result = new Map<string, string>();
  const fields = value.fields ?? value.columns ?? value.schema;
  if (!Array.isArray(fields)) return result;
  for (const item of fields) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const field = item as Record<string, unknown>;
    const id = text(field.id ?? field.fieldId ?? field.unid);
    const name = text(field.name ?? field.title ?? field.displayName);
    if (id && name) result.set(name, id);
  }
  return result;
}

function entities(data: Record<string, unknown>): Entity[] {
  const result: Entity[] = [];
  const visit = (value: unknown, parentBaseId = "", parentName = ""): void => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const item = value as Record<string, unknown>;
    const name = text(item.name ?? item.title ?? item.displayName ?? item.label);
    const id = text(item.id ?? item.entityId ?? item.unid ?? item.tableId);
    const baseId = text(item.baseId ?? item.base_id ?? item.parentId ?? parentBaseId);
    const tableId = text(item.tableId ?? item.table_id ?? (name && baseId ? id : ""));
    if (name && id) result.push({ id, name, qualifiedName: `${parentName} ${name}`.trim(), baseId, tableId, fields: fieldMap(item) });
    for (const key of ["children", "tables", "entities", "items"]) {
      const children = item[key];
      if (Array.isArray(children)) for (const child of children) visit(child, baseId || parentBaseId, `${parentName} ${name}`.trim());
    }
  };
  for (const item of arrays(data)) visit(item);
  return result;
}

function tables(data: Record<string, unknown>, wanted: string): WeeklyReportTable[] {
  const matches = entities(data).filter(item => item.name.includes(wanted) || wanted.includes(item.name)
    || item.qualifiedName.includes(wanted) || wanted.includes(item.qualifiedName));
  return matches.map(selected => ({ baseId: selected.baseId || selected.id, tableId: selected.tableId || selected.id,
    name: selected.name, fields: selected.fields }));
}

function bestTable(data: Record<string, unknown>, wanted: string): WeeklyReportTable | undefined {
  const matches = tables(data, wanted);
  const selected = matches.sort((a, b) => Number(b.tableId !== "") - Number(a.tableId !== ""))[0];
  return selected;
}

function cellValues(record: Record<string, unknown>): Record<string, unknown> {
  return object(record.cells ?? record.fields ?? record.values);
}

function findCell(cells: Record<string, unknown>, fields: Map<string, string>, names: string[]): unknown {
  for (const name of names) {
    const id = fields.get(name);
    if (id && id in cells) return cells[id];
    if (name in cells) return cells[name];
  }
  return undefined;
}

export class WeeklyReportSource {
  constructor(private readonly mcp: DingTalkTableMcp) {}

  async discover(wanted: string): Promise<WeeklyReportTable> {
    const found = await this.discoverAll(wanted);
    const selected = found.find(table => table.name === wanted) ?? found.find(table => table.name.includes(wanted)) ?? found[0];
    if (selected) return selected;
    throw new McpQueryError(`DingTalk table '${wanted}' was not found`);
  }

  async discoverAll(wanted: string): Promise<WeeklyReportTable[]> {
    const found = new Map<string, WeeklyReportTable>();
    for (const type of ["TABLE", "DATASHEET", "BASE"] as const) {
      try {
        const data = await this.mcp.searchEntities(type, wanted);
        for (const table of tables(data, wanted)) found.set(`${table.baseId}:${table.tableId}`, table);
      } catch (error) {
        if (!(error instanceof McpQueryError)) throw error;
      }
    }
    return [...found.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  async records(table: WeeklyReportTable): Promise<Array<{ id: string; cells: Record<string, unknown> }>> {
    const output: Array<{ id: string; cells: Record<string, unknown> }> = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 1000; page++) {
      const data = await this.mcp.queryRecords({ baseId: table.baseId, tableId: table.tableId, limit: 100, ...(cursor ? { cursor } : {}) });
      for (const [name, id] of fieldMap(data)) table.fields.set(name, id);
      const records = data.records;
      if (!Array.isArray(records)) throw new McpQueryError("DingTalk table query returned no records");
      for (const entry of records) {
        const record = object(entry);
        const id = text(record.recordId ?? record.id);
        if (!id || seen.has(id)) throw new McpQueryError("Invalid or repeated DingTalk record ID");
        seen.add(id); output.push({ id, cells: cellValues(record) });
      }
      const next = data.nextCursor;
      if (next !== undefined && next !== null && typeof next !== "string") throw new McpQueryError("Invalid DingTalk pagination cursor");
      cursor = next || undefined;
      if (!cursor) return output;
      if (cursor.startsWith("error-v1:")) throw new McpQueryError("DingTalk table pagination failed");
    }
    throw new McpQueryError("DingTalk table pagination exceeded the safety limit");
  }

  tasks(table: WeeklyReportTable, records: Array<{ id: string; cells: Record<string, unknown> }>): WeeklyTask[] {
    return records.map(record => ({ id: record.id,
      date: date(findCell(record.cells, table.fields, ["日期", "任务日期", "计划完成时间"])),
      content: text(findCell(record.cells, table.fields, ["任务内容", "任务名称", "内容", "工作内容"])),
      person: text(findCell(record.cells, table.fields, ["人员", "姓名", "执行人"])),
      progress: text(findCell(record.cells, table.fields, ["进度", "状态"])),
      type: text(findCell(record.cells, table.fields, ["任务类型", "类型"])),
    })).filter(item => item.date && item.content);
  }

  async write(table: WeeklyReportTable, recordId: string | undefined, cells: Record<string, unknown>): Promise<Record<string, unknown>> {
    const args = { baseId: table.baseId, tableId: table.tableId, records: recordId ? [{ recordId, cells }] : [{ cells }] };
    return recordId ? this.mcp.writeRecords("update_records", args) : this.mcp.writeRecords("create_records", args);
  }

  static cell(cells: Record<string, unknown>, table: WeeklyReportTable, name: string, value: unknown): void {
    const id = table.fields.get(name) ?? name;
    cells[id] = value;
  }

  static recordName(table: WeeklyReportTable, record: { cells: Record<string, unknown> }): string {
    return text(findCell(record.cells, table.fields, ["姓名", "人员", "primaryDoc"]));
  }

  static recordContent(table: WeeklyReportTable, record: { cells: Record<string, unknown> }): string {
    return text(findCell(record.cells, table.fields, ["本周工作内容", "工作内容", "任务内容", "内容"]));
  }

  static recordParent(table: WeeklyReportTable, record: { cells: Record<string, unknown> }): string {
    return text(findCell(record.cells, table.fields, ["父记录", "parent"]));
  }
}
