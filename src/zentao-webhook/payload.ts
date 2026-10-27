import { zentaoTime, type ZentaoBug } from "../reporting/zentao.js";
import type { AiSummary } from "../ai/summary.js";
import type { BugSummaryFacts } from "./insights.js";

export class InvalidZentaoWebhook extends Error {}
export type BugWebhookAction = "opened" | "edited";
export interface BugPriorityChange { from: number; to: number }
export interface BugOpenedHook {
  bugId: number;
  action?: BugWebhookAction;
  actor?: string;
  occurredAt?: string;
  comment?: string;
  operationContent?: string;
}
export interface BugCreatedPayload {
  bug: ZentaoBug;
  productName: string;
  projectId?: number;
  projectName?: string;
  group: "app" | "web";
  openedBy: string;
  creatorName?: string;
  assigneeName?: string;
  assigneeUserId?: string;
  assigneeUserIdStatus?: "matched" | "not_found" | "ambiguous" | "unavailable" | "not_configured";
  steps?: string;
  aiSummary?: AiSummary;
  aiFacts?: BugSummaryFacts;
  action?: BugWebhookAction;
  priorityChanged?: boolean;
  comment?: string;
  operationContent?: string;
  url: string;
}

export function parseBugPriorityChange(value: string | undefined): BugPriorityChange | undefined {
  if (!value) return undefined;
  // A BUG title/link may mention priorities and other numbers without recording a field change.
  // Only accept an explicit change statement when no persisted priority baseline exists.
  const change = /(?:^|[\r\n；;])\s*(?:优先级|priority)\s*[:：]?\s*(?:由|从|(?:changed\s+)?from)\s*P?([1-4])\s*(?:改为|变更为|调整为|变为|到|至|to)\s*P?([1-4])(?=$|[\s。；;，,])/i.exec(value);
  return change ? { from: Number(change[1]), to: Number(change[2]) } : undefined;
}

/** ZenTao custom ("other") webhooks contain selected action fields, not a BUG object. */
export function parseBugWebhook(input: unknown): BugOpenedHook | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidZentaoWebhook();
  const value = input as Record<string, unknown>;
  if (typeof value.objectType !== "string" || typeof value.action !== "string") throw new InvalidZentaoWebhook();
  if (value.objectType.toLowerCase() !== "bug") return undefined;
  const rawAction = value.action.toLowerCase();
  const action: BugWebhookAction | undefined = rawAction === "opened" ? "opened"
    : rawAction === "edited" || rawAction === "edit" || rawAction === "updated" ? "edited" : undefined;
  if (!action) return undefined;
  if (!(typeof value.objectID === "number" || typeof value.objectID === "string" && /^\d+$/.test(value.objectID))) throw new InvalidZentaoWebhook();
  const bugId = Number(value.objectID);
  if (!Number.isSafeInteger(bugId) || bugId < 1) throw new InvalidZentaoWebhook();
  if (value.actor !== undefined && (typeof value.actor !== "string" || value.actor.length > 200)) throw new InvalidZentaoWebhook();
  const optionalText = (name: string, limit: number): string | undefined => {
    const candidate = value[name];
    if (candidate === undefined || candidate === null || candidate === "") return undefined;
    if (typeof candidate !== "string" || candidate.length > limit) throw new InvalidZentaoWebhook();
    const normalized = candidate.trim();
    return normalized || undefined;
  };
  let occurredAt: string | undefined;
  if (value.date !== undefined && value.date !== "") {
    try {
      const time = zentaoTime(value.date);
      if (time === undefined) throw new InvalidZentaoWebhook();
      occurredAt = new Date(time).toISOString();
    } catch { throw new InvalidZentaoWebhook(); }
  }
  // project=0 is valid. Product, links and titles are obtained from the authenticated API.
  return { bugId, action, actor: typeof value.actor === "string" ? value.actor.trim() : undefined, occurredAt,
    ...(action === "edited" ? { comment: optionalText("comment", 2000), operationContent: optionalText("text", 4000) } : {}) };
}

export function parseBugOpenedHook(input: unknown): BugOpenedHook | undefined {
  const hook = parseBugWebhook(input);
  return hook?.action === "opened" ? hook : undefined;
}

export function parseBugEditedHook(input: unknown): BugOpenedHook | undefined {
  const hook = parseBugWebhook(input);
  return hook?.action === "edited" ? hook : undefined;
}
