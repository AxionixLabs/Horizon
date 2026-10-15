import { randomUUID } from "node:crypto";
import { DingTalkTableMcp, McpQueryError, object } from "../integrations/dingtalk-table-mcp.js";
import { isWorkday, type WorkCalendar } from "../integrations/work-calendar.js";

export interface WeeklyReportTable {
  baseId: string;
  tableId: string;
  name: string;
  fields: Map<string, string>;
  baseName?: string;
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

export const WEEKLY_REPORT_FIELDS = ["姓名", "组别", "职位", "本周工作内容", "进度", "下周工作计划"] as const;

interface BaseSummary { id: string; name: string }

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

function fieldMap(value: Record<string, unknown>): Map<string, string> {
  const result = new Map<string, string>();
  const fields = value.fields ?? value.columns ?? value.schema;
  if (!Array.isArray(fields)) return result;
  for (const item of fields) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const field = item as Record<string, unknown>;
    const id = text(field.id ?? field.fieldId ?? field.unid);
    const name = text(field.name ?? field.fieldName ?? field.title ?? field.displayName);
    if (id && name) result.set(name, id);
  }
  return result;
}

function normalized(value: string): string {
  return value.replace(/\s+/g, "").toLocaleLowerCase();
}

function baseSummaries(data: Record<string, unknown>): BaseSummary[] {
  const values = data.bases;
  if (!Array.isArray(values)) return [];
  return values.flatMap(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const item = value as Record<string, unknown>;
    const id = text(item.baseId ?? item.id);
    const name = text(item.baseName ?? item.name ?? item.title);
    return id && name ? [{ id, name }] : [];
  });
}

function baseTables(data: Record<string, unknown>, base: BaseSummary): WeeklyReportTable[] {
  const values = data.tables;
  if (!Array.isArray(values)) return [];
  return values.flatMap(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const item = value as Record<string, unknown>;
    const tableId = text(item.tableId ?? item.id);
    const name = text(item.tableName ?? item.name ?? item.title);
    return tableId && name ? [{ baseId: base.id, tableId, name, baseName: base.name, fields: fieldMap(item) }] : [];
  });
}

function matchingBase(value: BaseSummary, wanted: string): boolean {
  const actual = normalized(value.name);
  const expected = normalized(wanted);
  return actual === expected || actual.includes(expected) || expected.includes(actual);
}

function selectTable(found: WeeklyReportTable[], wanted: string, referenceDate?: string, strictReference = false): WeeklyReportTable | undefined {
  const exactBaseId = found.find(table => table.baseName && normalized(table.baseName) === normalized(wanted))?.baseId;
  const candidates = exactBaseId ? found.filter(table => table.baseId === exactBaseId) : found;
  const month = referenceDate?.slice(0, 7);
  const selected = candidates.find(table => table.name === wanted)
    ?? candidates.find(table => table.name.includes(wanted))
    ?? (month ? candidates.find(table => table.name === month || table.name.startsWith(`${month}-`)) : undefined);
  if (selected || strictReference) return selected;
  return candidates.sort((left, right) => right.name.localeCompare(left.name))[0];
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

function userRefs(value: unknown): Array<{ userId: string; corpId: string }> {
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const value = item as Record<string, unknown>;
    const userId = text(value.userId ?? value.uid);
    const corpId = text(value.corpId);
    return userId ? [{ userId, corpId }] : [];
  });
}

function resolvedPerson(value: unknown, names: Map<string, string>): string {
  const values = Array.isArray(value) ? value : [value];
  return values.map(item => {
    const direct = text(item);
    if (direct) return direct;
    const ref = userRefs(item)[0];
    return ref ? names.get(ref.userId) ?? "" : "";
  }).filter(Boolean).join("、");
}

export class WeeklyReportSource {
  constructor(private readonly mcp: DingTalkTableMcp) {}

  async discover(wanted: string, referenceDate?: string): Promise<WeeklyReportTable> {
    const selected = selectTable(await this.discoverAll(wanted), wanted, referenceDate);
    if (selected) return selected;
    throw new McpQueryError(`DingTalk table '${wanted}' was not found`);
  }

  async discoverAll(wanted: string): Promise<WeeklyReportTable[]> {
    return this.discoverBases(wanted);
  }

  private async discoverBases(wanted: string): Promise<WeeklyReportTable[]> {
    let bases = baseSummaries(await this.mcp.searchBases(wanted));
    if (!bases.length) bases = baseSummaries(await this.mcp.listBases({ limit: 30 }));
    const matching = bases.filter(base => matchingBase(base, wanted));
    if (!matching.length) return [];
    const found = new Map<string, WeeklyReportTable>();
    for (const base of matching) {
      const data = await this.mcp.getBase(base.id);
      for (const table of baseTables(data, base)) found.set(`${table.baseId}:${table.tableId}`, table);
    }
    const byBase = new Map<string, WeeklyReportTable[]>();
    for (const table of found.values()) byBase.set(table.baseId, [...(byBase.get(table.baseId) ?? []), table]);
    for (const [baseId, tables] of byBase) {
      const details = await Promise.all(Array.from({ length: Math.ceil(tables.length / 10) }, (_, index) =>
        this.mcp.getTables(baseId, tables.slice(index * 10, index * 10 + 10).map(table => table.tableId))));
      for (const detail of details) {
        for (const table of baseTables(detail, { id: baseId, name: tables[0]?.baseName ?? "" })) {
          const target = found.get(`${baseId}:${table.tableId}`);
          if (target) for (const [name, id] of table.fields) target.fields.set(name, id);
        }
      }
    }
    return [...found.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  static isReportTable(table: WeeklyReportTable): boolean {
    return WEEKLY_REPORT_FIELDS.every(field => table.fields.has(field));
  }

  async tasksForDates(wanted: string, dates: string[]): Promise<WeeklyTask[]> {
    const months = [...new Set(dates.map(value => value.slice(0, 7)).filter(value => /^20\d{2}-\d{2}$/.test(value)))].sort();
    if (!months.length) return [];
    const found = await this.discoverAll(wanted);
    const tables = months.map(month => selectTable(found, wanted, `${month}-01`, true));
    if (tables.some(table => !table)) throw new McpQueryError(`DingTalk table '${wanted}' was not found`);
    const groups = await Promise.all(tables.map(async table => {
      const value = table!;
      return this.tasks(value, await this.records(value));
    }));
    return groups.flat();
  }

  async records(table: WeeklyReportTable): Promise<Array<{ id: string; cells: Record<string, unknown> }>> {
    if (!table.fields.size) {
      const details = await this.mcp.getTables(table.baseId, [table.tableId]);
      const match = baseTables(details, { id: table.baseId, name: table.baseName ?? "" }).find(item => item.tableId === table.tableId);
      if (match) for (const [name, id] of match.fields) table.fields.set(name, id);
    }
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

  async tasks(table: WeeklyReportTable, records: Array<{ id: string; cells: Record<string, unknown> }>): Promise<WeeklyTask[]> {
    const names = new Map<string, string>();
    const personField = table.fields.get("人员");
    const refs = new Map<string, { userId: string; corpId: string }>();
    if (personField) for (const record of records) {
      for (const ref of userRefs(record.cells[personField])) refs.set(ref.userId, ref);
    }
    for (const ref of refs.values()) {
      const data = await this.mcp.searchPeople(ref.userId);
      const candidates = Array.isArray(data.candidates) ? data.candidates : [];
      const match = candidates.find(candidate => {
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
        const person = (candidate as Record<string, unknown>).person;
        if (!person || typeof person !== "object" || Array.isArray(person)) return false;
        const value = person as Record<string, unknown>;
        return text(value.userId ?? value.uid) === ref.userId
          && (!ref.corpId || text(value.corpId) === ref.corpId);
      });
      if (match && typeof match === "object" && !Array.isArray(match)) {
        const name = text((match as Record<string, unknown>).name);
        if (name) names.set(ref.userId, name);
      }
    }
    return records.map(record => ({ id: record.id,
      date: date(findCell(record.cells, table.fields, ["日期"])),
      content: text(findCell(record.cells, table.fields, ["任务内容", "任务名称", "内容", "工作内容"])),
      person: resolvedPerson(findCell(record.cells, table.fields, ["人员"]), names),
      progress: text(findCell(record.cells, table.fields, ["进度", "状态"])),
      type: text(findCell(record.cells, table.fields, ["任务类型", "类型"])),
    })).filter(item => item.date && item.content);
  }

  async write(table: WeeklyReportTable, recordId: string | undefined, cells: Record<string, unknown>, parentRecordId?: string): Promise<Record<string, unknown>> {
    if (recordId) return this.mcp.writeRecords("update_records", { baseId: table.baseId, tableId: table.tableId, records: [{ recordId, cells }] });
    const args = { baseId: table.baseId, tableId: table.tableId, records: [{ cells }], clientToken: randomUUID(),
      ...(parentRecordId ? { parentRecordId } : {}) };
    return parentRecordId ? this.mcp.writeRecords("create_sub_records", args) : this.mcp.writeRecords("create_records", args);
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
    const value = findCell(record.cells, table.fields, ["父记录"]);
    if (Array.isArray(value)) return value.map(item => this.recordParentValue(item)).find(Boolean) ?? "";
    return this.recordParentValue(value);
  }

  private static recordParentValue(value: unknown): string {
    if (!value || typeof value !== "object" || Array.isArray(value)) return text(value);
    const item = value as Record<string, unknown>;
    const linked = item.linkedRecordIds;
    if (Array.isArray(linked)) return text(linked[0]);
    return text(item.recordId ?? item.id);
  }
}
