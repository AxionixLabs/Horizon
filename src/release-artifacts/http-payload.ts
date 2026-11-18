import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import busboy from "busboy";
import type { ApiRequest } from "../core/http-routes.js";

export const MAX_RELEASE_BYTES = 200 * 1024 * 1024;
export const MAX_RELEASE_BODY_BYTES = MAX_RELEASE_BYTES + 2 * 1024 * 1024;

const MAX_FIELD_BYTES = 16 * 1024;
const ALLOWED_FIELDS = new Set([
  "project", "channel", "file", "release_notes", "change_log", "update_description",
  "version", "build", "package_name", "bundle_id",
]);

export class ReleaseUploadInputError extends Error {
  constructor(readonly field: string, message = `invalid release upload field: ${field}`) {
    super(message);
    this.name = "ReleaseUploadInputError";
  }
}

export interface ParsedReleaseUpload {
  fields: Record<string, string>;
  filePath: string;
  fileName: string;
  size: number;
  sha256: string;
}

function headerValue(headers: ApiRequest["headers"], name: string): string {
  const value = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function contentType(headers: ApiRequest["headers"]): string {
  return headerValue(headers, "content-type").split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function safeFileName(value: string): string {
  const name = basename(value.replaceAll("\\", "/"));
  if (!name || name === "." || name.length > 180 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ReleaseUploadInputError("file", "file name is invalid");
  }
  return name;
}

function fieldValue(fields: Record<string, string>, headers: ApiRequest["headers"], field: string, header: string): string | undefined {
  return fields[field] ?? (headerValue(headers, header).trim() || undefined);
}

async function parseRaw(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"], tempDir: string): Promise<ParsedReleaseUpload> {
  const fileName = safeFileName(headerValue(headers, "x-filename") || "release.bin");
  const filePath = join(tempDir, `${randomUUID()}.upload`);
  const hash = createHash("sha256");
  let size = 0;
  try {
    await mkdir(tempDir, { recursive: true });
    const output = createWriteStream(filePath, { flags: "wx", mode: 0o600 });
    for await (const chunk of body) {
      const value = Buffer.from(chunk);
      size += value.length;
      if (size > MAX_RELEASE_BYTES) throw new ReleaseUploadInputError("file", "release file exceeds 200 MB");
      hash.update(value);
      if (!output.write(value)) await new Promise<void>((resolve, reject) => {
        output.once("drain", resolve);
        output.once("error", reject);
      });
    }
    await new Promise<void>((resolve, reject) => {
      output.once("error", reject);
      output.end(() => resolve());
    });
    if (size === 0) throw new ReleaseUploadInputError("file", "release file is empty");
    const fields: Record<string, string> = {};
    for (const [field, header] of [["project", "x-release-project"], ["channel", "x-release-channel"],
      ["release_notes", "x-release-notes"], ["version", "x-release-version"], ["build", "x-release-build"],
      ["package_name", "x-package-name"], ["bundle_id", "x-bundle-id"]] as const) {
      const value = headerValue(headers, header).trim();
      if (value) fields[field] = value;
    }
    return { fields, filePath, fileName, size, sha256: hash.digest("hex") };
  } catch (error) {
    await rm(filePath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function parseMultipart(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"], tempDir: string): Promise<ParsedReleaseUpload> {
  const header = headerValue(headers, "content-type");
  const filePath = join(tempDir, `${randomUUID()}.upload`);
  const fields: Record<string, string> = {};
  const hash = createHash("sha256");
  let fileName = "";
  let size = 0;
  let fileSeen = false;
  let filePipeline: Promise<void> | undefined;
  let fileError: Error | undefined;

  await mkdir(tempDir, { recursive: true });
  const parser = busboy({
    headers: { "content-type": header },
    limits: { fields: 20, fieldSize: MAX_FIELD_BYTES, files: 1, fileSize: MAX_RELEASE_BYTES, parts: 24 },
  });
  const finished = new Promise<void>((resolve, reject) => {
    parser.on("field", (name, value) => {
      if (!ALLOWED_FIELDS.has(name)) { reject(new ReleaseUploadInputError(name)); return; }
      if (name === "file") { reject(new ReleaseUploadInputError(name)); return; }
      if (Object.hasOwn(fields, name)) { reject(new ReleaseUploadInputError(name, `${name} must be provided once`)); return; }
      fields[name] = value;
    });
    parser.on("file", (name, file, info) => {
      if (name !== "file" || fileSeen) {
        file.resume();
        reject(new ReleaseUploadInputError(name, "exactly one file field named 'file' is required"));
        return;
      }
      fileSeen = true;
      try { fileName = safeFileName(info.filename ?? "release.bin"); }
      catch (error) { file.resume(); reject(error); return; }
      const output = createWriteStream(filePath, { flags: "wx", mode: 0o600 });
      file.on("limit", () => { fileError = new ReleaseUploadInputError("file", "release file exceeds 200 MB"); });
      filePipeline = pipeline(Readable.from(file), output).catch(error => { fileError = error instanceof Error ? error : new Error("file write failed"); });
      // Start the file pipeline before observing data. Attaching a data listener
      // first would put Busboy's stream into flowing mode and could allow the
      // pipeline to miss the first chunks.
      file.on("data", (chunk: Buffer) => { size += chunk.length; hash.update(chunk); });
    });
    parser.on("partsLimit", () => reject(new ReleaseUploadInputError("body", "too many multipart fields")));
    parser.on("filesLimit", () => reject(new ReleaseUploadInputError("file", "only one file is supported")));
    parser.on("fieldsLimit", () => reject(new ReleaseUploadInputError("body", "too many multipart fields")));
    parser.on("error", reject);
    parser.on("finish", async () => {
      try {
        await filePipeline;
        if (fileError) throw fileError;
        if (!fileSeen) throw new ReleaseUploadInputError("file", "file is required");
        if (!size) throw new ReleaseUploadInputError("file", "release file is empty");
        resolve();
      } catch (error) { reject(error); }
    });
  });
  try {
    for await (const chunk of body) {
      if (!parser.write(Buffer.from(chunk))) await new Promise<void>((resolve, reject) => {
        parser.once("drain", resolve);
        parser.once("error", reject);
      });
    }
    parser.end();
    await finished;
    return { fields, filePath, fileName, size, sha256: hash.digest("hex") };
  } catch (error) {
    parser.destroy();
    await rm(filePath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function parseReleaseUpload(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"], tempDir: string): Promise<ParsedReleaseUpload> {
  const type = contentType(headers);
  if (type === "multipart/form-data") return parseMultipart(body, headers, tempDir);
  if (type === "application/octet-stream" || type === "application/vnd.android.package-archive" || type === "application/octet-stream+ipa") {
    return parseRaw(body, headers, tempDir);
  }
  throw new ReleaseUploadInputError("body", "use multipart/form-data or application/octet-stream");
}
