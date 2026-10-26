import { zentaoTime, type ZentaoBug } from "../reporting/zentao.js";
import type { BugAiReview } from "./insights.js";

export class InvalidZentaoWebhook extends Error {}
export interface BugOpenedHook { bugId: number; actor?: string; occurredAt?: string }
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
  aiReview?: BugAiReview;
  url: string;
}

/** ZenTao custom ("other") webhooks contain selected action fields, not a BUG object. */
export function parseBugOpenedHook(input: unknown): BugOpenedHook | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidZentaoWebhook();
  const value = input as Record<string, unknown>;
  if (typeof value.objectType !== "string" || typeof value.action !== "string") throw new InvalidZentaoWebhook();
  if (value.objectType.toLowerCase() !== "bug" || value.action.toLowerCase() !== "opened") return undefined;
  if (!(typeof value.objectID === "number" || typeof value.objectID === "string" && /^\d+$/.test(value.objectID))) throw new InvalidZentaoWebhook();
  const bugId = Number(value.objectID);
  if (!Number.isSafeInteger(bugId) || bugId < 1) throw new InvalidZentaoWebhook();
  if (value.actor !== undefined && (typeof value.actor !== "string" || value.actor.length > 200)) throw new InvalidZentaoWebhook();
  let occurredAt: string | undefined;
  if (value.date !== undefined && value.date !== "") {
    try {
      const time = zentaoTime(value.date);
      if (time === undefined) throw new InvalidZentaoWebhook();
      occurredAt = new Date(time).toISOString();
    } catch { throw new InvalidZentaoWebhook(); }
  }
  // project=0 is valid. Product, links and titles are obtained from the authenticated API.
  return { bugId, actor: typeof value.actor === "string" ? value.actor.trim() : undefined, occurredAt };
}
