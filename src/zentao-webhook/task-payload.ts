import type { AiSummary } from "../ai/summary.js";
import { InvalidZentaoWebhook, parseBugOpenedHook } from "./payload.js";

export interface TaskOpenedHook { taskId: number; actor?: string; occurredAt?: string }
export interface TaskAttachment {
  name: string;
  url: string;
  extension: string;
  fileId?: number;
  size?: number;
  source: "upload" | "image" | "link";
}
export interface AttachmentEvidence extends TaskAttachment {
  status: "parsed" | "partial" | "unavailable" | "unsupported";
  reason?: string;
  text: string;
  images: number;
  imagesRead: number;
  truncated: boolean;
}
export interface ZentaoTask {
  id: number; title: string; type: string; status: string; priority: number;
  projectId: number; executionId: number; storyId: number;
  creatorAccount: string; assigneeAccount: string;
  openedAt: string; deadline: string; description: string;
  attachments: TaskAttachment[];
}
export interface TaskCreatedPayload {
  task: ZentaoTask;
  projectName: string;
  creatorName: string;
  assigneeName: string;
  assigneeUserId?: string;
  assigneeUserIdStatus?: "matched" | "not_found" | "ambiguous" | "unavailable" | "not_configured";
  attachments: AttachmentEvidence[];
  aiSummary?: AiSummary;
  aiFacts?: unknown;
  url: string;
}

export function parseTaskOpenedHook(input: unknown): TaskOpenedHook | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidZentaoWebhook();
  const value = input as Record<string, unknown>;
  if (typeof value.objectType !== "string" || typeof value.action !== "string") throw new InvalidZentaoWebhook();
  if (value.objectType.toLowerCase() !== "task" || value.action.toLowerCase() !== "opened") return undefined;
  const hook = parseBugOpenedHook({ ...value, objectType: "bug" })!;
  return { taskId: hook.bugId, actor: hook.actor, occurredAt: hook.occurredAt };
}
