import type { RenderedMessage } from "../notifications/types.js";
import type { AiSummary } from "../ai/summary.js";
import type { WebTaskSyncConfig } from "./config.js";
import { DingTalkTableMcp, McpQueryError, object } from "../integrations/dingtalk-table-mcp.js";
import { PeopleResolver, peopleFrom, type TaskPerson } from "./people.js";

export interface WebTask {
  id: string; name: string; details: string; system: string; status: string;
  requesters?: TaskPerson[]; products?: TaskPerson[]; developers?: TaskPerson[];
  change?: { kind: "created" | "updated"; fields: string[] };
}
export interface WebTaskBatch { tasks: WebTask[]; tableUrl: string; detectedAt: string; aiSummary?: AiSummary }
export interface WebTaskSource {
  collect(signal: AbortSignal): Promise<WebTask[]>;
  enrich?(tasks: WebTask[], signal: AbortSignal): Promise<WebTask[]>;
}

const FIELDS = { name: "HYG97Kg", details: "cQMo3Bj", system: "R89rQJI", status: "8G5gJHa",
  requesters: "MOLCYjm", products: "sKxpcLt", developers: "6MlzeRN" };
const textValue = (value: unknown): string => typeof value === "string" ? value.trim() : "";
function optionName(value: unknown): string { return value ? textValue(object(value).name) : ""; }

export function tableUrl(config: WebTaskSyncConfig): string {
  return `https://alidocs.dingtalk.com/i/nodes/${config.baseId}?entrance=data&sheetId=${config.tableId}`;
}

export class DingTalkWebTaskSource implements WebTaskSource {
  private readonly people = new PeopleResolver();
  constructor(private readonly config: WebTaskSyncConfig, private readonly request: typeof fetch = fetch) {}

  async enrich(tasks: WebTask[], signal: AbortSignal): Promise<WebTask[]> {
    if (!tasks.length) return [];
    const client = new DingTalkTableMcp(this.config.mcpUrl, AbortSignal.any([signal, AbortSignal.timeout(120_000)]), this.request);
    try {
      await client.initialize();
      const enriched = structuredClone(tasks);
      for (const task of enriched) {
        for (const role of ["requesters", "products", "developers"] as const) {
          const people: TaskPerson[] = [];
          for (const person of task[role] ?? []) people.push(await this.people.resolve(person, client));
          task[role] = people;
        }
      }
      return enriched;
    } finally { await client.close(); }
  }

  async collect(signal: AbortSignal): Promise<WebTask[]> {
    const scanSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const client = new DingTalkTableMcp(this.config.mcpUrl, scanSignal, this.request);
    const tasks = new Map<string, WebTask>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      await client.initialize();
      do {
        scanSignal.throwIfAborted();
        const data = await client.queryRecords({ baseId: this.config.baseId, tableId: this.config.tableId,
          fieldIds: Object.values(FIELDS), limit: 100, ...(cursor ? { cursor } : {}) });
        if (!Array.isArray(data.records)) throw new McpQueryError("DingTalk query returned no record list");
        for (const entry of data.records) {
          const record = object(entry);
          if (typeof record.recordId !== "string" || !record.recordId || tasks.has(record.recordId)) {
            throw new McpQueryError("Invalid or repeated DingTalk record ID; pagination discarded");
          }
          const cells = object(record.cells);
          if (cells[FIELDS.name] != null && typeof cells[FIELDS.name] !== "string") {
            throw new McpQueryError("Unsupported DingTalk task name format");
          }
          tasks.set(record.recordId, { id: record.recordId, name: textValue(cells[FIELDS.name]),
            details: textValue(cells[FIELDS.details]), system: optionName(cells[FIELDS.system]), status: optionName(cells[FIELDS.status]),
            requesters: peopleFrom(cells[FIELDS.requesters]), products: peopleFrom(cells[FIELDS.products]),
            developers: peopleFrom(cells[FIELDS.developers]) });
        }
        const next = data.nextCursor;
        if (next != null && typeof next !== "string") throw new McpQueryError("Invalid DingTalk pagination cursor");
        cursor = (next as string | undefined) || undefined;
        if (cursor && (cursor.startsWith("error-v1:") || cursors.has(cursor) || cursors.size >= 999)) {
          throw new McpQueryError("Unsafe DingTalk pagination cursor; scan discarded");
        }
        if (cursor) cursors.add(cursor);
      } while (cursor);
      // An empty placeholder is not a task; it becomes new when its name is filled in.
      return [...tasks.values()].filter(task => task.name);
    } finally { await client.close(); }
  }
}

function safeText(value: string, limit: number): string {
  const plain = [...value.replace(/\s+/g, " ").trim()];
  const clipped = plain.length > limit ? plain.slice(0, limit).join("") + "…" : plain.join("");
  return clipped.replace(/[\\`*_{}\[\]()<>#+!|]/g, "\\$&").replace(/@/g, "＠");
}

export function formatWebTasks(batch: WebTaskBatch): RenderedMessage {
  const people = (values?: TaskPerson[]) => safeText(values?.length
    ? values.map(person => person.name || "姓名不可见（详见任务表）").join("、") : "未填写", 100);
  const updated = batch.tasks.filter(task => task.change?.kind === "updated").length;
  const label = updated === 0 ? "新增" : updated === batch.tasks.length ? "更新" : "动态";
  const title = `📋 Web任务${label} · ${batch.tasks.length}项`;
  const summaries = new Map(batch.aiSummary?.status === "generated"
    ? batch.aiSummary.items.map(item => [item.ref, item.text.trim()]) : []);
  const items = batch.tasks.map((task, index) => `**${index + 1}. ${safeText(task.name, 80)}**\n\n`
    + (task.change?.kind === "updated" ? `已更新：${task.change.fields.map(field => safeText(field, 20)).join("、")}\n\n`
      : updated ? "新增任务\n\n" : "")
    + `所属系统：${safeText(task.system || "未填写", 40)}｜状态：${safeText(task.status || "未填写", 30)}\n\n`
    + `需求方：${people(task.requesters)}\n\n产品：${people(task.products)}\n\n开发：${people(task.developers)}\n\n`
    + (summaries.get(task.id) ? `AI 摘要：${safeText(summaries.get(task.id)!, 180)}`
      : `内容：${safeText(task.details || "详见任务表", 220)}`));
  return { title, markdown: `### ${title}\n\n${items.join("\n\n")}`, atAll: false,
    actions: [{ title: "查看任务表", url: batch.tableUrl, openIn: "workspace" }] };
}
