import { createHash } from "node:crypto";
import { ZENTAO_ATTACHMENT_CATEGORIES, ZENTAO_BUG_TYPES, ZENTAO_SUBMISSION_SOURCES, type AiOneClickPrompt,
  type LogSubmissionInput, type ZentaoAttachmentCategory, type ZentaoBugAttachment, type ZentaoBugSourceContext,
  type ZentaoBugType, type ZentaoSubmissionSource } from "./types.js";

export const MAX_LOG_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 64 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
export const MAX_PROMPT_CHARACTERS = 16_000;

export class InvalidLogSubmission extends Error {
  constructor(readonly field: string) {
    super(`Invalid log submission field: ${field}`);
  }
}

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidLogSubmission("body");
  return input as Record<string, unknown>;
}

function integer(value: unknown, field: string, minimum: number, maximum?: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || (maximum !== undefined && Number(value) > maximum)) {
    throw new InvalidLogSubmission(field);
  }
  return Number(value);
}

function optionalInteger(value: unknown, field: string): number | undefined {
  return value === undefined || value === "" ? undefined : integer(value, field, 0);
}

function singleLineText(value: unknown, field: string, maximum: number, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || /[\u0000\r\n]/.test(value)) throw new InvalidLogSubmission(field);
  const normalized = value.trim();
  if ((required && !normalized) || Array.from(normalized).length > maximum) throw new InvalidLogSubmission(field);
  return normalized || undefined;
}

function promptField(content: string, labels: string[], field: string): string {
  for (const label of labels) {
    const pattern = new RegExp(`^\\s*${label}\\s*[:：]\\s*(.+?)\\s*$`, "imu");
    const match = pattern.exec(content);
    if (match?.[1]) return match[1].trim();
  }
  throw new InvalidLogSubmission(field);
}

function aiOneClickPrompt(value: unknown): AiOneClickPrompt {
  if (typeof value !== "string" || value.includes("\u0000")) throw new InvalidLogSubmission("prompt");
  const content = value.trim();
  if (!content || Array.from(content).length > MAX_PROMPT_CHARACTERS) throw new InvalidLogSubmission("prompt");
  const defectValue = promptField(content, ["缺陷发生时间", "defectOccurredAt"], "prompt.defectOccurredAt");
  const defectMatch = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?/.exec(defectValue);
  if (!defectMatch) throw new InvalidLogSubmission("prompt.defectOccurredAt");
  const defectOccurredAt = defectMatch[0];
  const parts = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(defectOccurredAt)!;
  const parsedDate = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), Number(parts[4]),
    Number(parts[5]), Number(parts[6])));
  if (parsedDate.getUTCFullYear() !== Number(parts[1]) || parsedDate.getUTCMonth() !== Number(parts[2]) - 1
    || parsedDate.getUTCDate() !== Number(parts[3]) || parsedDate.getUTCHours() !== Number(parts[4])
    || parsedDate.getUTCMinutes() !== Number(parts[5]) || parsedDate.getUTCSeconds() !== Number(parts[6])) {
    throw new InvalidLogSubmission("prompt.defectOccurredAt");
  }
  const applicationValue = promptField(content, ["目标应用", "目标应用包名", "packageName"], "prompt.packageName");
  const packageName = /[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+/.exec(applicationValue)?.[0];
  if (!packageName || packageName.length > 255) throw new InvalidLogSubmission("prompt.packageName");
  const openedBuild = promptField(content, ["影响版本", "openedBuild"], "prompt.openedBuild");
  if (!/^trunk$/i.test(openedBuild)) throw new InvalidLogSubmission("prompt.openedBuild");
  return { content, defectOccurredAt, packageName, openedBuild: ["trunk"],
    sha256: createHash("sha256").update(content, "utf8").digest("hex") };
}

function source(value: Record<string, unknown>): ZentaoBugSourceContext & { submissionSource: ZentaoSubmissionSource } {
  if (typeof value.submissionSource !== "string"
    || !ZENTAO_SUBMISSION_SOURCES.includes(value.submissionSource as ZentaoSubmissionSource)) {
    throw new InvalidLogSubmission("submissionSource");
  }
  let type: ZentaoBugType | undefined;
  if (value.type !== undefined && value.type !== "") {
    if (typeof value.type !== "string" || !ZENTAO_BUG_TYPES.includes(value.type as ZentaoBugType)) {
      throw new InvalidLogSubmission("type");
    }
    type = value.type as ZentaoBugType;
  }
  const assignedTo = singleLineText(value.assignedTo, "assignedTo", 100);
  const project = optionalInteger(value.project, "project");
  const execution = optionalInteger(value.execution, "execution");
  const story = optionalInteger(value.story, "story");
  return {
    productID: integer(value.productID, "productID", 1),
    submissionSource: value.submissionSource as ZentaoSubmissionSource,
    ...(assignedTo ? { assignedTo } : {}),
    ...(type ? { type } : {}),
    ...(project === undefined ? {} : { project }),
    ...(execution === undefined ? {} : { execution }),
    severity: value.severity === undefined || value.severity === "" ? 3 : integer(value.severity, "severity", 1, 4),
    pri: value.pri === undefined || value.pri === "" ? 3 : integer(value.pri, "pri", 1, 4),
    ...(story === undefined ? {} : { story }),
  };
}

function attachmentCategory(value: unknown): ZentaoAttachmentCategory {
  if (typeof value !== "string" || !ZENTAO_ATTACHMENT_CATEGORIES.includes(value as ZentaoAttachmentCategory)) {
    throw new InvalidLogSubmission("attachments.category");
  }
  return value as ZentaoAttachmentCategory;
}

function decodedBase64(value: unknown): Buffer {
  if (typeof value !== "string" || !value || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new InvalidLogSubmission("attachments.contentBase64");
  }
  const decoded = Buffer.from(value, "base64");
  if (!decoded.length || decoded.toString("base64") !== value) throw new InvalidLogSubmission("attachments.contentBase64");
  return decoded;
}

function defaultMediaType(category: ZentaoAttachmentCategory): string {
  return category === "log" ? "text/plain;charset=utf-8" : "application/octet-stream";
}

function parseAttachment(input: unknown): { attachment: ZentaoBugAttachment; size: number } {
  const value = object(input);
  const allowed = new Set(["category", "fileName", "mediaType", "content", "contentBase64"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new InvalidLogSubmission("attachments");
  const category = attachmentCategory(value.category);
  const fileName = singleLineText(value.fileName, "attachments.fileName", 255, true)!;
  if (/[\\/]/.test(fileName) || fileName === "." || fileName === "..") {
    throw new InvalidLogSubmission("attachments.fileName");
  }
  const mediaType = singleLineText(value.mediaType, "attachments.mediaType", 127) ?? defaultMediaType(category);
  if ((value.content === undefined) === (value.contentBase64 === undefined)) {
    throw new InvalidLogSubmission("attachments.content");
  }
  let bytes: Buffer;
  if (value.content !== undefined) {
    if (typeof value.content !== "string" || value.content.includes("\u0000") || !value.content.trim()) {
      throw new InvalidLogSubmission("attachments.content");
    }
    bytes = Buffer.from(value.content, "utf8");
  } else {
    bytes = decodedBase64(value.contentBase64);
  }
  const limit = category === "log" ? MAX_LOG_BYTES : MAX_ATTACHMENT_BYTES;
  if (bytes.length > limit) throw new InvalidLogSubmission("attachments.content");
  if (category === "log") {
    let content: string;
    try { content = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new InvalidLogSubmission("attachments.content"); }
    if (!content.trim() || content.includes("\u0000")) throw new InvalidLogSubmission("attachments.content");
  }
  return { attachment: { category, fileName, mediaType, contentBase64: bytes.toString("base64") }, size: bytes.length };
}

function attachments(value: Record<string, unknown>): ZentaoBugAttachment[] {
  const legacy = value.fileName !== undefined || value.content !== undefined || value.log !== undefined;
  if (legacy && value.attachments !== undefined) throw new InvalidLogSubmission("attachments");
  let inputs: unknown[];
  if (value.attachments !== undefined) {
    if (!Array.isArray(value.attachments) || !value.attachments.length || value.attachments.length > MAX_ATTACHMENTS) {
      throw new InvalidLogSubmission("attachments");
    }
    inputs = value.attachments;
  } else {
    if (value.content !== undefined && value.log !== undefined) throw new InvalidLogSubmission("content");
    inputs = [{ category: "log", fileName: value.fileName, mediaType: "text/plain;charset=utf-8",
      content: value.content ?? value.log }];
  }
  const parsed = inputs.map(parseAttachment);
  const names = new Set<string>();
  let total = 0;
  for (const item of parsed) {
    const normalizedName = item.attachment.fileName.toLocaleLowerCase("en-US");
    if (names.has(normalizedName)) throw new InvalidLogSubmission("attachments.fileName");
    names.add(normalizedName);
    total += item.size;
  }
  if (total > MAX_TOTAL_ATTACHMENT_BYTES) throw new InvalidLogSubmission("attachments");
  if (!parsed.some(item => item.attachment.category === "log")) throw new InvalidLogSubmission("attachments.log");
  return parsed.map(item => item.attachment);
}

export function parseLogSubmission(input: unknown): LogSubmissionInput {
  const value = object(input);
  const allowed = new Set(["submissionId", "submissionSource", "productID", "assignedTo", "type", "project", "execution",
    "severity", "pri", "story", "token", "prompt", "attachments", "fileName", "content", "log"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new InvalidLogSubmission("body");
  const submissionId = singleLineText(value.submissionId, "submissionId", 128);
  if (submissionId && !/^[A-Za-z0-9._:-]+$/.test(submissionId)) throw new InvalidLogSubmission("submissionId");
  const token = singleLineText(value.token, "token", 8_192, true)!;
  const sourceContext = source(value);
  const parsedAttachments = attachments(value);
  if (sourceContext.submissionSource === "manual_review") {
    if (value.prompt !== undefined) throw new InvalidLogSubmission("prompt");
    return { ...sourceContext, token, attachments: parsedAttachments, ...(submissionId ? { submissionId } : {}) };
  }
  const prompt = aiOneClickPrompt(value.prompt);
  for (const category of ["log", "screen_recording", "screenshot"] as const) {
    if (!parsedAttachments.some(attachment => attachment.category === category)) {
      throw new InvalidLogSubmission(`attachments.${category}`);
    }
  }
  return { ...sourceContext, prompt, token, attachments: parsedAttachments, ...(submissionId ? { submissionId } : {}) };
}
