import { parseSubmissionOs } from "./payload.js";
import { createHash } from "node:crypto";
import { ZENTAO_ATTACHMENT_CATEGORIES, ZENTAO_ATTACHMENT_ROLES, ZENTAO_SUBMISSION_SOURCES,
  type AiOneClickPromptInput, type LogSubmissionInput, type SubmissionPrecondition, type ZentaoAttachmentCategory, type ZentaoAttachmentRole,
  type ZentaoBugAttachment, type ZentaoBugSourceContext, type ZentaoSubmissionSource } from "./types.js";

export const MAX_LOG_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 64 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
export const MAX_PROMPT_CHARACTERS = 16_000;
export const MAX_EDITED_STEPS = 8;
export const MAX_EDITED_STEP_CHARACTERS = 300;
export const MAX_EDITED_ACTUAL_RESULT_CHARACTERS = 800;
export const MAX_EDITED_EXPECTED_RESULT_CHARACTERS = 800;

export type LogSubmissionDecision = {
  action: "create_bug" | "reanalyze";
  requestId: string;
  analysisRevision: number;
  token?: string;
  remark?: string;
  assignedTo?: string;
  editedPrecondition?: SubmissionPrecondition | null;
  editedSteps?: string[];
  editedActualResult?: string;
  editedExpectedResult?: string;
};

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

function singleLineText(value: unknown, field: string, maximum: number, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || /[\u0000\r\n]/.test(value)) throw new InvalidLogSubmission(field);
  const normalized = value.trim();
  if ((required && !normalized) || Array.from(normalized).length > maximum) throw new InvalidLogSubmission(field);
  return normalized || undefined;
}

function parsePrecondition(value: Record<string, unknown>): SubmissionPrecondition | null {
  const testVersion = singleLineText(value.testVersion, "testVersion", 64);
  const osVersion = singleLineText(value.osVersion, "osVersion", 64);
  return testVersion && osVersion ? { testVersion, osVersion } : null;
}

function freeText(value: unknown, field: string, maximum: number, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || value.includes("\u0000")) throw new InvalidLogSubmission(field);
  const normalized = value.trim();
  if ((required && !normalized) || Array.from(normalized).length > maximum) throw new InvalidLogSubmission(field);
  return normalized || undefined;
}

function booleanValue(value: unknown, field: string, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") throw new InvalidLogSubmission(field);
  return value;
}

function aiOneClickPrompt(value: unknown): AiOneClickPromptInput {
  if (typeof value !== "string" || value.includes("\u0000")) throw new InvalidLogSubmission("prompt");
  const content = value.trim();
  if (!content || Array.from(content).length > MAX_PROMPT_CHARACTERS) throw new InvalidLogSubmission("prompt");
  return { content, openedBuild: ["trunk"],
    sha256: createHash("sha256").update(content, "utf8").digest("hex") };
}

function source(value: Record<string, unknown>): Omit<ZentaoBugSourceContext, "type" | "project" | "execution" | "story">
  & { submissionSource: ZentaoSubmissionSource } {
  if (typeof value.submissionSource !== "string"
    || !ZENTAO_SUBMISSION_SOURCES.includes(value.submissionSource as ZentaoSubmissionSource)) {
    throw new InvalidLogSubmission("submissionSource");
  }
  const assignedTo = singleLineText(value.assignedTo, "assignedTo", 100);
  const os = parseSubmissionOs(value.os, () => new InvalidLogSubmission("os"));
  const productID = value.productID === undefined || value.productID === ""
    ? undefined : integer(value.productID, "productID", 1);
  return {
    ...(productID === undefined ? {} : { productID }),
    submissionSource: value.submissionSource as ZentaoSubmissionSource,
    ...(os ? { os } : {}),
    ...(assignedTo ? { assignedTo } : {}),
    severity: value.severity === undefined || value.severity === "" ? 3 : integer(value.severity, "severity", 1, 4),
    pri: value.pri === undefined || value.pri === "" ? 3 : integer(value.pri, "pri", 1, 4),
  };
}

function attachmentCategory(value: unknown): ZentaoAttachmentCategory {
  if (typeof value !== "string" || !ZENTAO_ATTACHMENT_CATEGORIES.includes(value as ZentaoAttachmentCategory)) {
    throw new InvalidLogSubmission("attachments.category");
  }
  return value as ZentaoAttachmentCategory;
}

function attachmentRole(value: unknown, category: ZentaoAttachmentCategory): ZentaoAttachmentRole | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !ZENTAO_ATTACHMENT_ROLES.includes(value as ZentaoAttachmentRole)) {
    throw new InvalidLogSubmission("attachments.role");
  }
  const role = value as ZentaoAttachmentRole;
  const valid = category === "log" ? role === "source_log"
    : category === "screen_recording" ? role === "defect_recording"
      : category === "screenshot" ? ["defect_screenshot", "expected_screenshot", "reference_image"].includes(role)
        : role === "other";
  if (!valid) throw new InvalidLogSubmission("attachments.role");
  return role;
}

function decodedBase64(value: unknown): Buffer {
  if (typeof value !== "string" || !value || value.length % 4 !== 0) {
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
  const allowed = new Set(["category", "role", "fileName", "mediaType", "content", "contentBase64"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new InvalidLogSubmission("attachments");
  const category = attachmentCategory(value.category);
  const role = attachmentRole(value.role, category);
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
  return { attachment: { category, ...(role ? { role } : {}), fileName, mediaType,
    contentBase64: bytes.toString("base64") }, size: bytes.length };
}

function attachments(value: Record<string, unknown>): ZentaoBugAttachment[] {
  const legacy = value.fileName !== undefined || value.content !== undefined || value.log !== undefined;
  if (legacy && value.attachments !== undefined) throw new InvalidLogSubmission("attachments");
  let inputs: unknown[];
  if (value.attachments !== undefined) {
    if (!Array.isArray(value.attachments) || value.attachments.length > MAX_ATTACHMENTS) {
      throw new InvalidLogSubmission("attachments");
    }
    inputs = value.attachments;
  } else if (legacy) {
    if (value.content !== undefined && value.log !== undefined) throw new InvalidLogSubmission("content");
    inputs = [{ category: "log", fileName: value.fileName, mediaType: "text/plain;charset=utf-8",
      content: value.content ?? value.log }];
  } else {
    inputs = [];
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
  return parsed.map(item => item.attachment);
}

export function parseLogSubmission(input: unknown): LogSubmissionInput {
  const value = object(input);
  const allowed = new Set(["submissionId", "previousSubmissionId", "submissionSource", "submitterName", "submitterAccount",
    "projectName", "os", "testVersion", "osVersion", "templateId", "templateName", "remark", "echo", "productID", "assignedTo",
    "severity", "pri", "token", "prompt", "attachments", "fileName", "content", "log"]);
  const unknownField = Object.keys(value).find(key => !allowed.has(key));
  if (unknownField) throw new InvalidLogSubmission(`body.${unknownField}`);
  const submissionId = singleLineText(value.submissionId, "submissionId", 128);
  if (submissionId && !/^[A-Za-z0-9._:-]+$/.test(submissionId)) throw new InvalidLogSubmission("submissionId");
  const previousSubmissionId = singleLineText(value.previousSubmissionId, "previousSubmissionId", 128);
  if (previousSubmissionId && !/^[A-Za-z0-9._:-]+$/.test(previousSubmissionId)) {
    throw new InvalidLogSubmission("previousSubmissionId");
  }
  if (submissionId && previousSubmissionId === submissionId) throw new InvalidLogSubmission("previousSubmissionId");
  const token = singleLineText(value.token, "token", 8_192, true)!;
  const echo = booleanValue(value.echo, "echo", true);
  const name = singleLineText(value.submitterName, "submitterName", 100);
  const account = singleLineText(value.submitterAccount, "submitterAccount", 100);
  const sourceContext = { ...source(value), precondition: parsePrecondition(value),
    ...(name || account ? { submitter: { ...(name ? { name } : {}), ...(account ? { account } : {}) } } : {}) };
  if (value.projectName !== undefined) {
    sourceContext.projectName = singleLineText(value.projectName, "projectName", 128, true);
  }
  if (value.templateName !== undefined) {
    if (value.templateId !== undefined || previousSubmissionId || typeof value.templateName !== "string"
      || value.templateName.length > 80) throw new InvalidLogSubmission("templateName");
    sourceContext.templateName = singleLineText(value.templateName, "templateName", 80, true);
  }
  if (value.templateId !== undefined) {
    const id = singleLineText(value.templateId, "templateId", 64, true);
    if (!id || !/^[A-Za-z0-9._-]+$/.test(id) || sourceContext.projectName || sourceContext.productID || previousSubmissionId)
      throw new InvalidLogSubmission("templateId");
    sourceContext.templateId = id;
  }
  if (value.remark !== undefined && (!sourceContext.templateId || value.prompt !== undefined))
    throw new InvalidLogSubmission("remark");
  const parsedAttachments = attachments(value);
  if (sourceContext.submissionSource === "manual_review") {
    if (!previousSubmissionId && !sourceContext.projectName && !sourceContext.templateId && !sourceContext.templateName && value.prompt === undefined) {
      if (sourceContext.productID === undefined) throw new InvalidLogSubmission("productID");
      return { ...sourceContext, token, echo, attachments: parsedAttachments, ...(submissionId ? { submissionId } : {}) };
    }
  } else {
    if (previousSubmissionId) throw new InvalidLogSubmission("previousSubmissionId");
    if (sourceContext.productID !== undefined) throw new InvalidLogSubmission("productID");
  }
  const content = value.remark === undefined ? value.prompt : value.remark;
  const prompt = aiOneClickPrompt(sourceContext.templateId && content === undefined && parsedAttachments.length
    ? "请根据所附材料分析缺陷。" : content);
  return { ...sourceContext, ...(previousSubmissionId ? { previousSubmissionId } : {}), prompt, token, echo, attachments: parsedAttachments,
    ...(submissionId ? { submissionId } : {}) };
}

export function parseLogSubmissionDecision(input: unknown): LogSubmissionDecision {
  const value = object(input);
  const allowed = new Set(["action", "requestId", "analysisRevision", "token", "remark", "assignedTo", "editedPrecondition", "editedSteps", "editedActualResult", "editedExpectedResult"]);
  const unknownField = Object.keys(value).find(key => !allowed.has(key));
  if (unknownField) throw new InvalidLogSubmission(`body.${unknownField}`);
  if (value.action !== "create_bug" && value.action !== "reanalyze") throw new InvalidLogSubmission("action");
  const requestId = singleLineText(value.requestId, "requestId", 128, true)!;
  if (!/^[A-Za-z0-9._:-]+$/.test(requestId)) throw new InvalidLogSubmission("requestId");
  const analysisRevision = integer(value.analysisRevision, "analysisRevision", 1);
  const token = value.token === undefined ? undefined : singleLineText(value.token, "token", 8_192, true);
  if (token && /[\r\n]/.test(token)) throw new InvalidLogSubmission("token");
  const remark = value.remark === undefined ? undefined : freeText(value.remark, "remark", MAX_PROMPT_CHARACTERS, true);
  if (value.assignedTo !== undefined && value.action !== "create_bug") throw new InvalidLogSubmission("assignedTo");
  const assignedTo = value.assignedTo === undefined ? undefined : singleLineText(value.assignedTo, "assignedTo", 100, true);
  let editedPrecondition: SubmissionPrecondition | null | undefined;
  if (value.editedPrecondition !== undefined) {
    const edited = object(value.editedPrecondition);
    if (value.action !== "create_bug" || Object.keys(edited).some(key => key !== "testVersion" && key !== "osVersion")) {
      throw new InvalidLogSubmission("editedPrecondition");
    }
    editedPrecondition = parsePrecondition(edited);
  }
  let editedSteps: string[] | undefined;
  if (value.editedSteps !== undefined) {
    if (value.action !== "create_bug" || !Array.isArray(value.editedSteps)
      || value.editedSteps.length > MAX_EDITED_STEPS) {
      throw new InvalidLogSubmission("editedSteps");
    }
    editedSteps = value.editedSteps.map(step => freeText(step, "editedSteps", MAX_EDITED_STEP_CHARACTERS, true)!);
  }
  let editedActualResult: string | undefined;
  if (value.editedActualResult !== undefined) {
    if (value.action !== "create_bug") throw new InvalidLogSubmission("editedActualResult");
    editedActualResult = freeText(value.editedActualResult, "editedActualResult", MAX_EDITED_ACTUAL_RESULT_CHARACTERS, true);
  }
  let editedExpectedResult: string | undefined;
  if (value.editedExpectedResult !== undefined) {
    if (value.action !== "create_bug") throw new InvalidLogSubmission("editedExpectedResult");
    editedExpectedResult = freeText(value.editedExpectedResult, "editedExpectedResult", MAX_EDITED_EXPECTED_RESULT_CHARACTERS, true);
  }
  if (value.action === "create_bug" && !token) throw new InvalidLogSubmission("token");
  if (value.action === "reanalyze" && !remark) throw new InvalidLogSubmission("remark");
  return { action: value.action, requestId, analysisRevision, ...(token ? { token } : {}), ...(remark ? { remark } : {}),
    ...(assignedTo ? { assignedTo } : {}), ...(editedSteps ? { editedSteps } : {}), ...(editedActualResult ? { editedActualResult } : {}),
    ...(editedPrecondition !== undefined ? { editedPrecondition } : {}),
    ...(editedExpectedResult ? { editedExpectedResult } : {}) };
}
