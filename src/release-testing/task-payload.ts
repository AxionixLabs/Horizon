import { basename } from "node:path";
import busboy from "busboy";
import type { ApiRequest } from "../core/http-routes.js";

export const MAX_TASK_BODY_BYTES = 22 * 1024 * 1024;
const MAX_FIELD_BYTES = 64 * 1024;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const ALLOWED_FIELDS = new Set([
  "projectId", "title", "owner", "taskType", "testSupports", "developers", "priority", "assignees",
  "plannedSubmitDate", "plannedCompletionDate", "actualCompletionDate", "linkedTargets", "category", "targetId",
]);

export interface ParsedTaskAttachment { fileName: string; mediaType: string; size: number; data: Buffer }
export interface ParsedTaskCreate { fields: Record<string, string>; attachment?: ParsedTaskAttachment }

export class TaskUploadInputError extends Error {
  constructor(readonly field: string, message: string) { super(message); this.name = "TaskUploadInputError"; }
}

function headerValue(headers: ApiRequest["headers"], name: string): string {
  const value = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function safeFileName(value: string): string {
  const decoded = Buffer.from(value, "latin1").toString("utf8");
  const fileName = basename((decoded.includes("�") ? value : decoded).replaceAll("\\", "/"));
  if (!fileName || fileName === "." || fileName.length > 180 || /[\u0000-\u001f\u007f]/.test(fileName)) {
    throw new TaskUploadInputError("attachment", "提测单文件名无效");
  }
  return fileName;
}

function contentType(headers: ApiRequest["headers"]): string { return headerValue(headers, "content-type").split(";", 1)[0]?.trim().toLowerCase() ?? ""; }

function parseJson(body: Buffer): ParsedTaskCreate {
  if (!body.length) return { fields: {} };
  try {
    const value = JSON.parse(body.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object required");
    const fields: Record<string, string> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === "taskType" && typeof item !== "string") throw new Error("taskType must be text");
      if (key === "attachment") continue;
      if (typeof item === "string") fields[key] = item;
      else if (key === "assignees") fields[key] = JSON.stringify(item);
      else if (Array.isArray(item) && item.every(entry => typeof entry === "string")) fields[key] = JSON.stringify(item);
    }
    return { fields };
  } catch { throw new TaskUploadInputError("body", "新建任务请求无效"); }
}

async function parseMultipart(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"]): Promise<ParsedTaskCreate> {
  const fields: Record<string, string> = {};
  const chunks: Buffer[] = [];
  let attachment: ParsedTaskAttachment | undefined;
  let fileSeen = false;
  let fileSize = 0;
  let fileError: Error | undefined;
  const parser = busboy({ headers: { "content-type": headerValue(headers, "content-type") }, limits: { fields: 24, fieldSize: MAX_FIELD_BYTES, files: 1, fileSize: MAX_ATTACHMENT_BYTES, parts: 28 } });
  const finished = new Promise<void>((resolve, reject) => {
    parser.on("field", (name, value) => {
      if (!ALLOWED_FIELDS.has(name)) { reject(new TaskUploadInputError(name, `不支持的任务字段：${name}`)); return; }
      if (Object.hasOwn(fields, name)) { reject(new TaskUploadInputError(name, `${name} 只能填写一次`)); return; }
      fields[name] = value;
    });
    parser.on("file", (name, file, info) => {
      if (name !== "attachment" || fileSeen) {
        file.resume();
        reject(new TaskUploadInputError(name, "提测单只支持一个 attachment 文件"));
        return;
      }
      fileSeen = true;
      let fileName: string;
      try { fileName = safeFileName(info.filename ?? "submission-document"); }
      catch (error) { file.resume(); reject(error); return; }
      file.on("limit", () => { fileError = new TaskUploadInputError("attachment", "提测单不能超过 20 MB"); });
      file.on("data", (chunk: Buffer) => { fileSize += chunk.length; chunks.push(Buffer.from(chunk)); });
      file.on("end", () => { attachment = { fileName, mediaType: info.mimeType || "application/octet-stream", size: fileSize, data: Buffer.concat(chunks) }; });
    });
    parser.on("partsLimit", () => reject(new TaskUploadInputError("body", "任务字段数量过多")));
    parser.on("filesLimit", () => reject(new TaskUploadInputError("attachment", "提测单只支持一个文件")));
    parser.on("fieldsLimit", () => reject(new TaskUploadInputError("body", "任务字段数量过多")));
    parser.on("error", reject);
    parser.on("finish", () => { if (fileError) reject(fileError); else resolve(); });
  });
  // Validation can reject while the request stream is still being read. Attach a
  // handler immediately; awaiting the original promise below still reports the error.
  void finished.catch(() => undefined);
  try {
    for await (const chunk of body) {
      if (!parser.write(Buffer.from(chunk))) await new Promise<void>((resolve, reject) => { parser.once("drain", resolve); parser.once("error", reject); });
    }
    parser.end();
    await finished;
    return { fields, ...(attachment ? { attachment } : {}) };
  } catch (error) {
    parser.destroy();
    throw error;
  }
}

export async function parseTaskCreate(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"]): Promise<ParsedTaskCreate> {
  const type = contentType(headers);
  if (type === "multipart/form-data") return parseMultipart(body, headers);
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return parseJson(Buffer.concat(chunks));
}
