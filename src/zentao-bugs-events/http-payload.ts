import { InvalidLogSubmission, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_LOG_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES } from "./submission-payload.js";

export const MAX_SUBMISSION_BODY_BYTES = Math.ceil(MAX_TOTAL_ATTACHMENT_BYTES * 4 / 3) + 2 * 1024 * 1024;

export class UnsupportedLogSubmissionMediaType extends Error {}

function formString(form: FormData, name: string): string | undefined {
  const values = form.getAll(name);
  if (values.length > 1 || (values[0] !== undefined && typeof values[0] !== "string")) {
    throw new InvalidLogSubmission(name);
  }
  const value = values[0];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function formInteger(form: FormData, name: string): number | undefined {
  const value = formString(form, name);
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new InvalidLogSubmission(name);
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new InvalidLogSubmission(name);
  return number;
}

function formBoolean(form: FormData, name: string): boolean | undefined {
  const value = formString(form, name);
  if (value === undefined) return undefined;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  throw new InvalidLogSubmission(name);
}

function formStrings(form: FormData, name: string): string[] {
  const values = form.getAll(name);
  if (values.some(value => typeof value !== "string" || !value)) throw new InvalidLogSubmission(name);
  return values as string[];
}

async function multipartSubmission(raw: Buffer, header: string): Promise<Record<string, unknown>> {
  let form: FormData;
  try {
    form = await new Request("http://localhost/upload", { method: "POST", headers: { "content-type": header },
      body: new Uint8Array(raw) }).formData();
  } catch {
    throw new InvalidLogSubmission("body");
  }
  const allowed = new Set(["file", "category", "files[]", "categories[]", "attachmentRoles[]", "submissionId", "token", "productID",
    "previousSubmissionId", "submissionSource", "submitterName", "submitterAccount",
    "projectName", "os", "testVersion", "osVersion", "templateId", "templateName", "remark", "echo", "prompt", "assignedTo", "severity", "pri"]);
  const unknownField = [...form.keys()].find(key => !allowed.has(key));
  if (unknownField) throw new InvalidLogSubmission(`body.${unknownField}`);
  const legacyFiles = form.getAll("file");
  const files = form.getAll("files[]");
  if (legacyFiles.length && files.length) throw new InvalidLogSubmission("files[]");
  const selected = files.length ? files : legacyFiles;
  if (selected.length > MAX_ATTACHMENTS || selected.some(file => !(file instanceof File))) {
    throw new InvalidLogSubmission("files[]");
  }
  let categories: string[];
  let roles: string[] = [];
  if (files.length) {
    categories = formStrings(form, "categories[]");
    if (categories.length !== files.length || form.getAll("category").length) {
      throw new InvalidLogSubmission("categories[]");
    }
    roles = formStrings(form, "attachmentRoles[]");
    if (roles.length && roles.length !== files.length) throw new InvalidLogSubmission("attachmentRoles[]");
  } else if (legacyFiles.length) {
    if (legacyFiles.length !== 1 || form.getAll("categories[]").length || form.getAll("attachmentRoles[]").length) {
      throw new InvalidLogSubmission("file");
    }
    categories = [formString(form, "category") ?? "log"];
  } else {
    if (form.getAll("category").length || form.getAll("categories[]").length
      || form.getAll("attachmentRoles[]").length) throw new InvalidLogSubmission("files[]");
    categories = [];
  }
  const attachments: Array<Record<string, unknown>> = [];
  let total = 0;
  for (let index = 0; index < selected.length; index++) {
    const file = selected[index] as File;
    const category = categories[index]!;
    const limit = category === "log" ? MAX_LOG_BYTES : MAX_ATTACHMENT_BYTES;
    if (!file.size || file.size > limit) throw new InvalidLogSubmission("attachments.content");
    total += file.size;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) throw new InvalidLogSubmission("attachments");
    const bytes = Buffer.from(await file.arrayBuffer());
    attachments.push({ category, ...(roles[index] ? { role: roles[index] } : {}), fileName: file.name,
      ...(file.type ? { mediaType: file.type } : {}),
      contentBase64: bytes.toString("base64") });
  }
  const result: Record<string, unknown> = { attachments };
  for (const field of ["submissionId", "previousSubmissionId", "submissionSource", "submitterName", "submitterAccount",
    "projectName", "os", "testVersion", "osVersion", "templateId", "templateName", "remark", "prompt", "token", "assignedTo"] as const) {
    const value = formString(form, field);
    if (field === "templateName" && form.has(field) && value === undefined) throw new InvalidLogSubmission(field);
    if (value !== undefined) result[field] = value;
  }
  const echo = formBoolean(form, "echo");
  if (echo !== undefined) result.echo = echo;
  for (const field of ["productID", "severity", "pri"] as const) {
    const value = formInteger(form, field);
    if (value !== undefined) result[field] = value;
  }
  return result;
}

export async function parseLogSubmissionHttpBody(raw: Buffer,
  contentTypeHeader: string | string[] | undefined): Promise<unknown> {
  const header = Array.isArray(contentTypeHeader) ? contentTypeHeader[0] ?? "" : contentTypeHeader ?? "";
  const contentType = header.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType === "application/json") {
    if (!raw.length) throw new InvalidLogSubmission("body");
    try { return JSON.parse(raw.toString("utf8")); }
    catch { throw new InvalidLogSubmission("body"); }
  }
  if (contentType === "multipart/form-data") return multipartSubmission(raw, header);
  throw new UnsupportedLogSubmissionMediaType();
}
