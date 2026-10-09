import { randomUUID } from "node:crypto";
import { shanghaiDateTime, CHINA_CALENDAR } from "../reporting/calendar.js";
import { DingTalkTableMcp, McpQueryError, object } from "../task-sync/mcp.js";
import type { WeeklyReportConfig } from "./config.js";
import { decryptConnectionUrl, encryptConnectionUrl, validateConnectionUrl } from "./crypto.js";
import type { WeeklyReportRepository } from "./repository.js";
import { parseWeeklyIssue, WeeklyReportSource, type WeeklyReportIssue } from "./source.js";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS, type WeeklyReportConnection, type WeeklyReportEventPayload,
  type WeeklyReportGroup, type WeeklyReportPosition, type WeeklyReportPreview, type WeeklyReportRun } from "./types.js";

interface AiResult { model: string; apiStyle: "responses" | "chat-completions"; text: string }
type AiInvoke = (input: unknown, signal: AbortSignal) => Promise<unknown>;
type Publish = (event: { id: string; type: "weekly_report"; source: "dingtalk_table"; occurredAt: string; dedupKey: string; payload: WeeklyReportEventPayload }) => Promise<void>;

export type WeeklyReportAutomationResult =
  | { status: "not_due"; periodStart: string; periodEnd: string; dueAt: string }
  | { status: "already_applied"; runId: string; periodStart: string; periodEnd: string }
  | { status: "empty"; periodStart: string; periodEnd: string }
  | { status: "applied"; runId: string; periodStart: string; periodEnd: string };

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join("、");
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    for (const key of ["name", "text", "value", "title", "label"]) { const result = text(item[key]); if (result) return result; }
  }
  return "";
}

function requiredString(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new Error(`${name} is required`);
  return value.trim();
}

function selected<T extends string>(value: unknown, values: readonly T[], name: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) throw new Error(`${name} is invalid`);
  return value as T;
}

function parseAiItems(value: string, min: number, max: number): string[] {
  if (value.length > 12_000) throw new Error("AI summary is invalid");
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray((parsed as { items?: unknown }).items)) {
    throw new Error("AI summary is invalid");
  }
  const items = (parsed as { items: unknown[] }).items;
  if (items.length < min || items.length > max) throw new Error("AI summary count is invalid");
  return items.map(item => {
    const result = text(item && typeof item === "object" ? (item as Record<string, unknown>).text : item);
    if (!result || result.length > 180 || /https?:\/\/|www\./i.test(result)) throw new Error("AI summary item is invalid");
    return result;
  });
}

function aiText(result: unknown): string {
  const value = object(result);
  if (typeof value.text !== "string" || typeof value.model !== "string" || (value.apiStyle !== "responses" && value.apiStyle !== "chat-completions")) {
    throw new Error("AI response is invalid");
  }
  return value.text;
}

function formatTasks(tasks: Array<{ content: string; progress: string; type: string }>): Array<{ ref: string; text: string }> {
  return tasks.slice(0, 50).map((task, index) => ({ ref: String(index + 1), text: `${task.content.slice(0, 1_000)}（${task.progress || "未填写"}）` }));
}

function samePerson(value: string, name: string): boolean {
  return value === name || value.split(/[、,，\s]+/).includes(name);
}

function completedProgress(value: string): boolean {
  if (/(完成|已完成|关闭)/.test(value) || /^100%?$/.test(value.trim())) return true;
  const numeric = Number(value.trim());
  return Number.isFinite(numeric) && numeric >= 1 && numeric <= 1.000001;
}

function issuePeriods(issues: WeeklyReportIssue[], today: string): { current: WeeklyReportIssue; previous: WeeklyReportIssue } {
  const sorted = [...issues].sort((left, right) => right.start.localeCompare(left.start));
  const current = sorted.find(issue => issue.start <= today) ?? sorted[0];
  if (!current) throw new McpQueryError("No dated weekly report table was found");
  const previous = sorted.find(issue => issue.start < current.start);
  if (!previous) throw new McpQueryError("Previous weekly report table was not found");
  return { current, previous };
}

export class WeeklyReportService {
  constructor(
    private readonly config: WeeklyReportConfig,
    private readonly repository: WeeklyReportRepository,
    private readonly ai: AiInvoke,
    private readonly publish: Publish,
    private readonly maxOutputTokens = 768,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async configure(input: unknown): Promise<{ id: string; name: string; group: WeeklyReportGroup; position: WeeklyReportPosition; updatedAt: string }> {
    const value = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
    const name = requiredString(value.name, "name", 80);
    const url = validateConnectionUrl(value.url);
    const group = selected(value.group, WEEKLY_REPORT_GROUPS, "group");
    const position = selected(value.position, WEEKLY_REPORT_POSITIONS, "position");
    const id = typeof value.id === "string" && /^[0-9a-f-]{36}$/i.test(value.id) ? value.id : randomUUID();
    const at = new Date().toISOString();
    await this.repository.saveConnection({ id, name, group, position, encryptedUrl: encryptConnectionUrl(url, this.config), createdAt: at, updatedAt: at });
    return { id, name, group, position, updatedAt: at };
  }

  async preview(connectionId: string): Promise<WeeklyReportPreview> {
    const connection = await this.connection(connectionId);
    const url = decryptConnectionUrl(connection.encryptedUrl, this.config);
    const today = shanghaiDateTime(this.now()).slice(0, 10);
    const abort = new AbortController();
    const client = new DingTalkTableMcp(url, AbortSignal.any([abort.signal, AbortSignal.timeout(180_000)]));
    try {
      await client.initialize();
      const source = new WeeklyReportSource(client);
      const issues = (await source.discoverAll("智能信息化部 周报汇总")).filter(WeeklyReportSource.isReportTable)
        .map(table => parseWeeklyIssue(table, Number(today.slice(0, 4)), CHINA_CALENDAR)).filter((issue): issue is WeeklyReportIssue => Boolean(issue));
      const selected = issuePeriods(issues, today);
      const periods = { current: { start: selected.current.start, end: selected.current.end, workdays: selected.current.workdays },
        previous: { start: selected.previous.start, end: selected.previous.end, workdays: selected.previous.workdays } };
      const reportTable = selected.current.table;
      const taskTable = await source.discover("任务管理", selected.current.start);
      const records = await source.records(taskTable);
      const tasks = (await source.tasks(taskTable, records)).filter(task => samePerson(task.person, connection.name));
      const current = tasks.filter(task => periods.current.workdays.includes(task.date));
      const previousUnfinished = tasks.filter(task => periods.previous.workdays.includes(task.date)
        && !completedProgress(task.progress));
      const longTerm = current.filter(task => task.type.includes("长期") || task.content.includes("长期")).map(task => task.content);
      const thisWeekInput = formatTasks(current.filter(task => !longTerm.includes(task.content)));
      const previousInput = formatTasks(previousUnfinished);
      const thisWeek = await this.summarize("本周工作内容", thisWeekInput, 1, Math.min(5, Math.max(1, thisWeekInput.length)), abort.signal);
      const unfinished = await this.summarize("上周未完成内容", previousInput, 0, Math.min(5, previousInput.length), abort.signal);
      const nextWeek = thisWeek.length || unfinished.length || longTerm.length
        ? await this.nextWeekPlan(thisWeek, unfinished, longTerm, abort.signal) : "";
      const reportRecords = await source.records(reportTable);
      const targetRecord = reportRecords.find(record => WeeklyReportSource.recordName(reportTable, record) === connection.name
        && !WeeklyReportSource.recordParent(reportTable, record));
      const items = [...thisWeek.map(content => ({ content, progress: "进行中", nextWeek, longTerm: false })),
        ...longTerm.map(content => ({ content, progress: "长期", nextWeek: "", longTerm: true }))];
      const preview: WeeklyReportPreview = { connectionId, name: connection.name, group: connection.group, position: connection.position,
        current: periods.current, previous: periods.previous, thisWeek, unfinished, longTerm, nextWeek, items,
        targetTable: { baseId: reportTable.baseId, tableId: reportTable.tableId, name: reportTable.name },
        ...(targetRecord ? { targetRecordId: targetRecord.id, targetRootRecordId: targetRecord.id } : {}), generatedAt: new Date().toISOString() };
      const run: WeeklyReportRun = { id: randomUUID(), connectionId, periodStart: periods.current.start, periodEnd: periods.current.end,
        status: "preview", preview, createdAt: new Date().toISOString() };
      preview.runId = run.id;
      await this.repository.saveRun(run);
      await this.repository.touchConnection(connectionId, new Date().toISOString());
      return preview;
    } finally { abort.abort(); await client.close(); }
  }

  /** Run the durable weekly automation once. A preview is reused for the period so
   * the 15-minute poll cannot call the model repeatedly after a write failure. */
  async autoApply(connectionId: string): Promise<WeeklyReportAutomationResult> {
    const connection = await this.connection(connectionId);
    const currentTime = this.now();
    const today = shanghaiDateTime(currentTime).slice(0, 10);
    const current = await this.currentIssue(connection, today);
    const dueDate = current.workdays.at(-1);
    if (!dueDate) throw new Error("weekly report has no workday");
    const dueAt = Date.parse(`${dueDate}T17:30:00+08:00`);
    if (currentTime.getTime() < dueAt) {
      return { status: "not_due", periodStart: current.start, periodEnd: current.end,
        dueAt: new Date(dueAt).toISOString() };
    }
    const existing = await this.repository.getLatestRun(connectionId, current.start, current.end);
    if (existing?.status === "applied") {
      return { status: "already_applied", runId: existing.id, periodStart: current.start, periodEnd: current.end };
    }
    let run = existing?.status === "preview" ? existing : undefined;
    if (!run) {
      const preview = await this.preview(connectionId);
      run = await this.repository.getRun(preview.runId!);
    }
    if (!run) throw new Error("weekly report run was not saved");
    if (!run.preview.items.length) {
      return { status: "empty", periodStart: current.start, periodEnd: current.end };
    }
    const applied = await this.apply(connectionId, run.id);
    return { status: "applied", runId: applied.runId, periodStart: current.start, periodEnd: current.end };
  }

  async apply(connectionId: string, runId?: string): Promise<{ runId: string; status: "applied"; preview: WeeklyReportPreview }> {
    let run = runId ? await this.repository.getRun(runId) : undefined;
    if (run && run.connectionId !== connectionId) throw new Error("run does not belong to connection");
    if (!run) {
      const preview = await this.preview(connectionId);
      run = await this.repository.getRun(preview.runId!);
    }
    if (!run) throw new Error("weekly report run was not found");
    if (run.status === "applied") return { runId: run.id, status: "applied", preview: run.preview };
    const connection = await this.connection(connectionId);
    const url = decryptConnectionUrl(connection.encryptedUrl, this.config);
    const client = new DingTalkTableMcp(url, AbortSignal.timeout(120_000));
    try {
      await client.initialize();
      const source = new WeeklyReportSource(client);
      const today = shanghaiDateTime(this.now()).slice(0, 10);
      const issues = (await source.discoverAll("智能信息化部 周报汇总")).filter(WeeklyReportSource.isReportTable)
        .map(value => parseWeeklyIssue(value, Number(today.slice(0, 4)), CHINA_CALENDAR)).filter((issue): issue is WeeklyReportIssue => Boolean(issue));
      const currentIssue = issuePeriods(issues, today).current;
      if (currentIssue.start !== run.periodStart || currentIssue.end !== run.periodEnd) {
        throw new Error("weekly report period changed; regenerate the preview");
      }
      const table = currentIssue.table;
      const records = await source.records(table);
      if (!run.preview.items.length) throw new Error("no weekly report items were generated");
      const root = records.find(record => WeeklyReportSource.recordName(table, record) === connection.name
        && !WeeklyReportSource.recordParent(table, record));
      const children = new Map(records.filter(record => root && (record.id === root.id || WeeklyReportSource.recordParent(table, record) === root.id))
        .map(record => [WeeklyReportSource.recordContent(table, record), record] as const));
      let rootId = root?.id;
      for (const [index, item] of run.preview.items.entries()) {
        const cells: Record<string, unknown> = {};
        WeeklyReportSource.cell(cells, table, "姓名", connection.name);
        WeeklyReportSource.cell(cells, table, "本周工作内容", item.content);
        WeeklyReportSource.cell(cells, table, table.fields.has("计划完成时间") ? "计划完成时间" : "预计完成时间", run.preview.current.end);
        WeeklyReportSource.cell(cells, table, "进度", item.progress);
        WeeklyReportSource.cell(cells, table, "下周工作计划", item.nextWeek);
        WeeklyReportSource.cell(cells, table, "备注", index === 0 && run.preview.unfinished.length
          ? `上周未完成：${run.preview.unfinished.join("；")}` : "");
        WeeklyReportSource.cell(cells, table, "组别", connection.group);
        WeeklyReportSource.cell(cells, table, "职位", connection.position);
        const existing = index === 0 ? root : children.get(item.content);
        const result = await source.write(table, existing?.id, cells, index > 0 ? rootId : undefined);
        if (!rootId) rootId = WeeklyReportService.recordId(result);
        if (!rootId) throw new Error("DingTalk did not return the weekly report root record ID");
      }
      const appliedAt = new Date().toISOString();
      run = { ...run, status: "applied", appliedAt, preview: { ...run.preview, targetRecordId: rootId, targetRootRecordId: rootId } };
      await this.repository.saveRun(run);
      await this.publish({ id: randomUUID(), type: "weekly_report", source: "dingtalk_table", occurredAt: appliedAt,
        dedupKey: `weekly-report:${connection.id}:${run.periodStart}`, payload: { runId: run.id, name: connection.name, group: connection.group,
          position: connection.position, period: run.preview.current, reportTable: run.preview.targetTable,
          itemCount: run.preview.thisWeek.length, longTermCount: run.preview.longTerm.length } });
      return { runId: run.id, status: "applied", preview: run.preview };
    } finally { await client.close(); }
  }

  private async connection(id: string): Promise<WeeklyReportConnection> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("connection id is invalid");
    const value = await this.repository.getConnection(id);
    if (!value) throw new Error("weekly report connection was not found");
    return value;
  }

  private async currentIssue(connection: WeeklyReportConnection, today: string): Promise<WeeklyReportIssue> {
    const url = decryptConnectionUrl(connection.encryptedUrl, this.config);
    const client = new DingTalkTableMcp(url, AbortSignal.timeout(120_000));
    try {
      await client.initialize();
      const source = new WeeklyReportSource(client);
      const issues = (await source.discoverAll("智能信息化部 周报汇总")).filter(WeeklyReportSource.isReportTable)
        .map(table => parseWeeklyIssue(table, Number(today.slice(0, 4)), CHINA_CALENDAR))
        .filter((issue): issue is WeeklyReportIssue => Boolean(issue));
      return issuePeriods(issues, today).current;
    } finally { await client.close(); }
  }

  private static recordId(value: Record<string, unknown>): string {
    const records = Array.isArray(value.records) ? value.records : [];
    const first = records[0];
    if (first && typeof first === "object" && !Array.isArray(first)) {
      const item = first as Record<string, unknown>;
      if (typeof item.recordId === "string") return item.recordId;
      if (typeof item.id === "string") return item.id;
    }
    if (typeof value.recordId === "string") return value.recordId;
    if (typeof value.id === "string") return value.id;
    return "";
  }

  private async summarize(label: string, items: Array<{ ref: string; text: string }>, min: number, max: number, signal: AbortSignal): Promise<string[]> {
    if (!items.length) return [];
    if (!this.config.enabled) throw new Error("weekly report is disabled");
    const result = await this.ai({ input: JSON.stringify({ label, items }), instructions:
      `请把${label}概括为${min === 0 ? "不超过5条" : "3到5条"}具体工作内容，只依据输入事实，保留动作和结果，不补充未提供的人员、日期、数字或建议。`
      + "只返回 JSON：{\"items\":[{\"text\":\"...\"}]}，每条不超过120字。", maxOutputTokens: Math.min(768, this.maxOutputTokens) }, signal);
    return parseAiItems(aiText(result), min, max);
  }

  private async nextWeekPlan(thisWeek: string[], unfinished: string[], longTerm: string[], signal: AbortSignal): Promise<string> {
    const result = await this.ai({ input: JSON.stringify({ thisWeek, unfinished, longTerm }), instructions:
      "根据本周工作、上周未完成事项和长期事项，泛化生成精简的下周工作计划。只返回JSON：{\"text\":\"...\"}。最多3条，用分号连接；只保留可执行方向，不编造日期、负责人、数量或验收结果，最长120字。", maxOutputTokens: Math.min(768, this.maxOutputTokens) }, signal);
    const parsed: unknown = JSON.parse(aiText(result));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof (parsed as { text?: unknown }).text !== "string"
      || !(parsed as { text: string }).text.trim()) throw new Error("AI next-week plan is invalid");
    return (parsed as { text: string }).text.trim().slice(0, 120);
  }
}

