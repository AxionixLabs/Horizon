import { randomUUID } from "node:crypto";
import { shanghaiDateTime, CHINA_CALENDAR } from "../integrations/work-calendar.js";
import { DingTalkTableMcp, McpQueryError, object } from "../integrations/dingtalk-table-mcp.js";
import type { WeeklyReportConfig } from "./config.js";
import { decryptConnectionUrl, encryptConnectionUrl, validateConnectionUrl } from "./crypto.js";
import type { WeeklyReportRepository } from "./repository.js";
import { nextWorkWeekLastDay, reportPeriods } from "./period.js";
import { parseWeeklyIssue, WeeklyReportSource, type WeeklyReportIssue } from "./source.js";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS, type WeeklyReportConnection, type WeeklyReportEventPayload,
  type WeeklyReportGroup, type WeeklyReportMcpStage, type WeeklyReportPosition, type WeeklyReportPreview, type WeeklyReportRun } from "./types.js";

interface AiResult { model: string; apiStyle: "responses" | "chat-completions"; text: string }
interface SummaryInput { ref: string; text: string; progress: string }
interface SummaryItem { text: string; refs: string[] }
interface ReportContent { content: string; progress: string }
interface ClassifiedReportContent extends ReportContent { longTerm: boolean }
type AiInvoke = (input: unknown, signal: AbortSignal) => Promise<unknown>;
type Publish = (event: { id: string; type: "weekly_report"; source: "dingtalk_table"; occurredAt: string; dedupKey: string; payload: WeeklyReportEventPayload }) => Promise<void>;

export type WeeklyReportAutomationResult =
  | { status: "not_due"; periodStart: string; periodEnd: string; dueAt: string }
  | { status: "checked"; stage: "check_14"; periodStart: string; periodEnd: string }
  | { status: "mcp_unavailable"; stage: WeeklyReportMcpStage; periodStart: string; periodEnd: string }
  | { status: "manual_required"; stage: "writeback_1630"; periodStart: string; periodEnd: string }
  | { status: "already_applied"; runId: string; periodStart: string; periodEnd: string }
  | { status: "empty"; periodStart: string; periodEnd: string }
  | { status: "applied"; runId: string; periodStart: string; periodEnd: string };

export const WEEKLY_REPORT_MCP_CHECK_HOUR = 14;
export const WEEKLY_REPORT_AUTO_APPLY_HOUR = 16;
export const WEEKLY_REPORT_AUTO_APPLY_MINUTE = 30;

export function weeklyReportCheckAt(periodEnd: string): number {
  return Date.parse(`${periodEnd}T${String(WEEKLY_REPORT_MCP_CHECK_HOUR).padStart(2, "0")}:00:00+08:00`);
}

export function weeklyReportDueAt(periodEnd: string): number {
  return Date.parse(`${periodEnd}T${String(WEEKLY_REPORT_AUTO_APPLY_HOUR).padStart(2, "0")}:${String(WEEKLY_REPORT_AUTO_APPLY_MINUTE).padStart(2, "0")}:00+08:00`);
}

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

function parseAiItems(value: string, min: number, max: number, allowedRefs: string[]): SummaryItem[] {
  if (value.length > 12_000) throw new Error("AI summary is invalid");
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray((parsed as { items?: unknown }).items)) {
    throw new Error("AI summary is invalid");
  }
  const items = (parsed as { items: unknown[] }).items;
  if (items.length < min || items.length > max) throw new Error("AI summary count is invalid");
  const used = new Set<string>();
  return items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("AI summary item is invalid");
    const value = item as Record<string, unknown>;
    const result = text(value.text);
    const refs = Array.isArray(value.refs) ? value.refs : [];
    if (!result || result.length > 180 || /https?:\/\/|www\./i.test(result) || !refs.length
      || refs.some(ref => typeof ref !== "string" || !allowedRefs.includes(ref) || used.has(ref))) {
      throw new Error("AI summary item is invalid");
    }
    refs.forEach(ref => used.add(ref as string));
    return { text: result, refs: refs as string[] };
  });
}

function aiText(result: unknown): string {
  const value = object(result);
  if (typeof value.text !== "string" || typeof value.model !== "string" || (value.apiStyle !== "responses" && value.apiStyle !== "chat-completions")) {
    throw new Error("AI response is invalid");
  }
  return value.text;
}

function formatTasks(tasks: Array<{ content: string; progress: string; type: string }>): SummaryInput[] {
  return tasks.slice(0, 50).map((task, index) => ({ ref: String(index + 1), text: task.content.slice(0, 1_000),
    progress: normalizeProgress(task.progress) }));
}

function samePerson(value: string, name: string): boolean {
  return value === name || value.split(/[、,，\s]+/).includes(name);
}

function completedProgress(value: string): boolean {
  if (/(完成|已完成|关闭)/.test(value) || /^100%?$/.test(value.trim())) return true;
  const numeric = Number(value.trim());
  return Number.isFinite(numeric) && numeric >= 1 && numeric <= 1.000001;
}

export function normalizeProgress(value: string): "100%" | "进行中" {
  return completedProgress(value) ? "100%" : "进行中";
}

function issuePeriods(issues: WeeklyReportIssue[], today: string): { current: WeeklyReportIssue; previous: WeeklyReportIssue } {
  const sorted = [...issues].sort((left, right) => right.start.localeCompare(left.start));
  const current = sorted.find(issue => issue.start <= today) ?? sorted[0];
  if (!current) throw new McpQueryError("No dated weekly report table was found");
  const previous = sorted.find(issue => issue.start < current.start);
  if (!previous) throw new McpQueryError("Previous weekly report table was not found");
  return { current, previous };
}

export function progressForSummary(refs: string[], inputs: SummaryInput[]): string {
  const byRef = new Map(inputs.map(item => [item.ref, normalizeProgress(item.progress)]));
  const values = refs.map(ref => byRef.get(ref)).filter((value): value is "100%" | "进行中" => Boolean(value));
  if (!values.length) throw new Error("AI summary references no task progress");
  return values.includes("进行中") ? "进行中" : "100%";
}

export function splitNextWeekPlans(value: string): string[] {
  return value.split(/[;；]/).map(item => item.trim()).filter(Boolean);
}

function reportContentKey(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, "").replace(/[.!;,。！；，]+$/u, "").toLowerCase();
}

function uniqueReportContent(items: ClassifiedReportContent[]): ClassifiedReportContent[] {
  const unique = new Map<string, ClassifiedReportContent>();
  for (const item of items) {
    const content = item.content.trim();
    const key = reportContentKey(content);
    if (!key) continue;
    const existing = unique.get(key);
    if (!existing) {
      unique.set(key, { ...item, content });
      continue;
    }
    if (normalizeProgress(item.progress) === "进行中") existing.progress = "进行中";
  }
  return [...unique.values()];
}

function stripNextWeekPlanMetadata(value: string): string {
  return value.trim()
    .replace(/(?:^|[，,])\s*(?:负责人|责任人|交付人)(?:\s*(?:为|是|：|:))?\s*(?:待定|未定|暂无|[^，,；;。]*)/g, "")
    .replace(/(?:^|[，,])\s*由[^，,；;。]{0,40}负责/g, "")
    .replace(/(?:截止|截至|计划于|于)?\s*(?:20\d{2}[年./-]\s*\d{1,2}[月./-]\s*\d{1,2}日?|\d{1,2}月\d{1,2}日|(?:本|下)?(?:周|星期)[一二三四五六日天])(?:前|内|后)?(?:交付|完成|上线|验收|提交)?/g, "")
    .replace(/[，,]\s*(?=[，,。])/g, "")
    .replace(/^[，,。\s]+|[，,。\s]+$/g, "")
    .trim();
}

export function sanitizeNextWeekPlans(value: string, maxPlans = Number.POSITIVE_INFINITY): string {
  return splitNextWeekPlans(value)
    .map(stripNextWeekPlanMetadata)
    .filter(Boolean)
    .slice(0, maxPlans)
    .join("；");
}

export function buildWeeklyReportItems(thisWeek: ReportContent[], longTerm: ReportContent[], nextWeek: string,
  planDueDate = ""): WeeklyReportPreview["items"] {
  const plans = splitNextWeekPlans(sanitizeNextWeekPlans(nextWeek));
  let planIndex = 0;
  return uniqueReportContent([...thisWeek.map(item => ({ ...item, longTerm: false })),
    ...longTerm.map(item => ({ ...item, longTerm: true }))])
    .map(item => {
      const progress = normalizeProgress(item.progress);
      const plan = progress === "进行中" ? plans[planIndex++] ?? "" : "";
      return { ...item, progress, nextWeek: plan, planDueDate: plan ? planDueDate : "" };
    });
}

export function deduplicateWeeklyReportItems(items: WeeklyReportPreview["items"]): WeeklyReportPreview["items"] {
  const plans = items.flatMap(item => splitNextWeekPlans(sanitizeNextWeekPlans(item.nextWeek))
    .map(nextWeek => ({ nextWeek, planDueDate: item.planDueDate })));
  const content = uniqueReportContent(items.map(item => ({
    content: item.content, progress: item.progress, longTerm: item.longTerm,
  })));
  let planIndex = 0;
  return content.map(item => {
    const progress = normalizeProgress(item.progress);
    const plan = progress === "进行中" ? plans[planIndex++] : undefined;
    return { ...item, progress, nextWeek: plan?.nextWeek ?? "", planDueDate: plan?.planDueDate ?? "" };
  });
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
    const existing = await this.repository.getConnectionByName(name);
    const id = typeof value.id === "string" && /^[0-9a-f-]{36}$/i.test(value.id) ? value.id : existing?.id ?? randomUUID();
    const at = new Date().toISOString();
    await this.repository.saveConnection({ id, name, group, position, encryptedUrl: encryptConnectionUrl(url, this.config), createdAt: at, updatedAt: at });
    return { id, name, group, position, updatedAt: at };
  }

  async profile(connectionId: string): Promise<{ id: string; name: string; group: WeeklyReportGroup; position: WeeklyReportPosition; updatedAt: string }> {
    const connection = await this.connection(connectionId);
    return { id: connection.id, name: connection.name, group: connection.group, position: connection.position, updatedAt: connection.updatedAt };
  }

  /** Replace one user's encrypted MCP URL after an out-of-band login. The new
   * endpoint is initialized before it replaces the stored connection. */
  async verifyMcpConnectionUrl(value: unknown): Promise<string> {
    const url = validateConnectionUrl(value);
    await this.verifyMcpUrl(url);
    return url;
  }

  async replaceConnectionUrl(connectionId: string, value: unknown): Promise<{
    id: string; name: string; group: WeeklyReportGroup; position: WeeklyReportPosition; updatedAt: string;
  }> {
    const connection = await this.connection(connectionId);
    const url = await this.verifyMcpConnectionUrl(value);
    const updatedAt = new Date().toISOString();
    await this.repository.saveConnection({ ...connection, encryptedUrl: encryptConnectionUrl(url, this.config), updatedAt });
    await this.repository.clearMcpFailure(connectionId);
    return { id: connection.id, name: connection.name, group: connection.group, position: connection.position, updatedAt };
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
      const taskDates = [...periods.current.workdays, ...periods.previous.workdays];
      const tasks = (await source.tasksForDates("任务管理", taskDates)).filter(task => samePerson(task.person, connection.name));
      const current = tasks.filter(task => periods.current.workdays.includes(task.date));
      const previousUnfinished = tasks.filter(task => periods.previous.workdays.includes(task.date)
        && !completedProgress(task.progress));
      const longTermTasks = current.filter(task => task.type.includes("长期") || task.content.includes("长期"));
      const thisWeekInput = formatTasks(current.filter(task => !longTermTasks.includes(task)));
      const previousInput = formatTasks(previousUnfinished);
      const thisWeekSummary = await this.summarize("本周工作内容", thisWeekInput, 1, Math.min(5, Math.max(1, thisWeekInput.length)), abort.signal);
      const unfinishedSummary = await this.summarize("上周未完成内容", previousInput, 0, Math.min(5, previousInput.length), abort.signal);
      const unfinished = unfinishedSummary.map(item => item.text);
      const reportContent = uniqueReportContent([
        ...thisWeekSummary.map(item => ({ content: item.text, progress: progressForSummary(item.refs, thisWeekInput), longTerm: false })),
        ...longTermTasks.map(task => ({ content: task.content, progress: normalizeProgress(task.progress), longTerm: true })),
      ]);
      const thisWeekReport = reportContent.filter(item => !item.longTerm);
      const longTermReport = reportContent.filter(item => item.longTerm);
      const thisWeek = thisWeekReport.map(item => item.content);
      const longTerm = longTermReport.map(item => item.content);
      const ongoingThisWeek = thisWeekReport.filter(item => item.progress === "进行中");
      const ongoingLongTerm = longTermReport.filter(item => item.progress === "进行中");
      const ongoingCount = ongoingThisWeek.length + ongoingLongTerm.length;
      const nextWeek = ongoingCount
        ? await this.nextWeekPlan(ongoingThisWeek.map(item => item.content), unfinished,
          ongoingLongTerm.map(item => item.content), ongoingCount, abort.signal) : "";
      const planDueDate = nextWeek ? nextWorkWeekLastDay(periods.current.end, CHINA_CALENDAR) : "";
      const reportRecords = await source.records(reportTable);
      const targetRecord = reportRecords.find(record => WeeklyReportSource.recordName(reportTable, record) === connection.name
        && !WeeklyReportSource.recordParent(reportTable, record));
      const items = buildWeeklyReportItems(thisWeekReport, longTermReport, nextWeek, planDueDate);
      const preview: WeeklyReportPreview = { connectionId, name: connection.name, group: connection.group, position: connection.position,
        current: periods.current, previous: periods.previous, thisWeek, unfinished, longTerm, nextWeek, planDueDate, items,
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

  /** Run one of the two durable weekly checkpoints. The 14:00 checkpoint only
   * validates MCP; the 16:30 checkpoint validates again before writing the report. */
  async autoApply(connectionId: string, requestedStage?: WeeklyReportMcpStage): Promise<WeeklyReportAutomationResult> {
    const connection = await this.connection(connectionId);
    const currentTime = this.now();
    const today = shanghaiDateTime(currentTime).slice(0, 10);
    const calendarCurrent = reportPeriods(today, CHINA_CALENDAR).current;
    const dueAt = weeklyReportDueAt(calendarCurrent.end);
    if (calendarCurrent.end !== today || currentTime.getTime() < weeklyReportCheckAt(calendarCurrent.end)) {
      return { status: "not_due", periodStart: calendarCurrent.start, periodEnd: calendarCurrent.end,
        dueAt: new Date(dueAt).toISOString() };
    }
    const stage = requestedStage ?? (currentTime.getTime() >= dueAt ? "writeback_1630" : "check_14");
    if (stage === "writeback_1630" && currentTime.getTime() < dueAt) {
      return { status: "not_due", periodStart: calendarCurrent.start, periodEnd: calendarCurrent.end,
        dueAt: new Date(dueAt).toISOString() };
    }
    const savedStage = await this.repository.getMcpStage(connectionId, calendarCurrent.end, stage);
    if (savedStage?.status === "failed") {
      return stage === "writeback_1630"
        ? { status: "manual_required", stage, periodStart: calendarCurrent.start, periodEnd: calendarCurrent.end }
        : { status: "mcp_unavailable", stage, periodStart: calendarCurrent.start, periodEnd: calendarCurrent.end };
    }
    if (savedStage?.status === "passed" && stage === "check_14") {
      return { status: "checked", stage, periodStart: calendarCurrent.start, periodEnd: calendarCurrent.end };
    }
    let current: WeeklyReportIssue;
    try { current = await this.currentIssue(connection, today); }
    catch (error) {
      if (!(error instanceof McpQueryError) || !error.message.startsWith("DingTalk MCP ")) throw error;
      await this.repository.saveMcpStage(connectionId, calendarCurrent.end, stage, "failed", currentTime.toISOString());
      return { status: "mcp_unavailable", stage, periodStart: calendarCurrent.start, periodEnd: calendarCurrent.end };
    }
    if (current.workdays.at(-1) !== today) {
      throw new Error("weekly report table does not match the current week's last workday");
    }
    await this.repository.saveMcpStage(connectionId, calendarCurrent.end, stage, "passed", currentTime.toISOString());
    await this.repository.clearMcpFailure(connectionId);
    if (stage === "check_14") {
      return { status: "checked", stage, periodStart: current.start, periodEnd: current.end };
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
    if (run.periodStart !== current.start || run.periodEnd !== current.end) {
      throw new Error("weekly report period changed; regenerate the preview");
    }
    if (!run.preview.items.length) {
      return { status: "empty", periodStart: current.start, periodEnd: current.end };
    }
    const applied = await this.apply(connectionId, run.id);
    return { status: "applied", runId: applied.runId, periodStart: current.start, periodEnd: current.end };
  }

  async apply(connectionId: string, runId?: string): Promise<{ runId: string; status: "applied"; preview: WeeklyReportPreview }> {
    let run = runId ? await this.repository.getRun(runId) : undefined;
    if (runId && !run) throw new Error("weekly report run was not found; regenerate the preview");
    if (run && run.connectionId !== connectionId) throw new Error("run does not belong to connection");
    if (!run) {
      const preview = await this.preview(connectionId);
      run = await this.repository.getRun(preview.runId!);
    }
    if (!run) throw new Error("weekly report run was not found");
    if (run.status === "applied") return { runId: run.id, status: "applied", preview: run.preview };
    const items = deduplicateWeeklyReportItems(run.preview.items);
    run = { ...run, preview: { ...run.preview, items,
      thisWeek: items.filter(item => !item.longTerm).map(item => item.content),
      longTerm: items.filter(item => item.longTerm).map(item => item.content),
      nextWeek: items.map(item => item.nextWeek).filter(Boolean).join("；"),
      planDueDate: items.find(item => item.nextWeek)?.planDueDate ?? "" } };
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
      if (!items.length) throw new Error("no weekly report items were generated");
      const root = records.find(record => WeeklyReportSource.recordName(table, record) === connection.name
        && !WeeklyReportSource.recordParent(table, record));
      const children = new Map(records.filter(record => root && (record.id === root.id || WeeklyReportSource.recordParent(table, record) === root.id))
        .map(record => [WeeklyReportSource.recordContent(table, record), record] as const));
      let rootId = root?.id;
      for (const [index, item] of items.entries()) {
        const cells: Record<string, unknown> = {};
        WeeklyReportSource.cell(cells, table, "姓名", connection.name);
        WeeklyReportSource.cell(cells, table, "本周工作内容", item.content);
        WeeklyReportSource.cell(cells, table, "进度", item.progress);
        WeeklyReportSource.cell(cells, table, "下周工作计划", item.nextWeek);
        if (item.planDueDate && table.fields.has("计划完成时间")) {
          WeeklyReportSource.cell(cells, table, "计划完成时间", item.planDueDate);
        }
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

  private async verifyMcpUrl(url: string): Promise<void> {
    const client = new DingTalkTableMcp(url, AbortSignal.timeout(120_000));
    try { await client.initialize(); }
    finally { await client.close(); }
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

  private async summarize(label: string, items: SummaryInput[], min: number, max: number, signal: AbortSignal): Promise<SummaryItem[]> {
    if (!items.length) return [];
    if (!this.config.enabled) throw new Error("weekly report is disabled");
    const result = await this.ai({ input: JSON.stringify({ label, items }), instructions:
      `请把${label}概括为${min}到${max}条具体工作内容，各条内容不得重复；只依据输入事实，保留动作和结果，不补充未提供的人员、日期、数字或建议。`
      + "每条摘要必须通过 refs 列出使用的输入 ref；一个 ref 只能出现一次。只返回 JSON：{\"items\":[{\"text\":\"...\",\"refs\":[\"1\"]}]}，每条不超过120字。",
    maxOutputTokens: Math.min(768, this.maxOutputTokens) }, signal);
    return parseAiItems(aiText(result), min, max, items.map(item => item.ref));
  }

  private async nextWeekPlan(thisWeek: string[], unfinished: string[], longTerm: string[], maxPlans: number, signal: AbortSignal): Promise<string> {
    const planLimit = Math.min(3, Math.max(1, maxPlans));
    const result = await this.ai({ input: JSON.stringify({ thisWeek, unfinished, longTerm }), instructions:
      `根据本周工作、上周未完成事项和长期事项，泛化生成精简的下周工作计划。只返回JSON：{\"text\":\"...\"}。最多${planLimit}条，用分号连接，条数内容不得重复；每条只写计划动作，不要写负责人、责任人、交付人、日期、星期、交付日期或截止日期，计划完成时间由独立字段填写，最长120字。`, maxOutputTokens: Math.min(768, this.maxOutputTokens) }, signal);
    const parsed: unknown = JSON.parse(aiText(result));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof (parsed as { text?: unknown }).text !== "string"
      || !(parsed as { text: string }).text.trim()) throw new Error("AI next-week plan is invalid");
    return sanitizeNextWeekPlans((parsed as { text: string }).text, planLimit).slice(0, 120);
  }
}

