import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { ChatCompletionsAdapter } from "../ai/adapters/chat-completions.js";
import { ResponsesAdapter } from "../ai/adapters/responses.js";
import { loadAiConfig } from "../ai/config.js";
import { AiError } from "../ai/errors.js";
import { AiService } from "../ai/service.js";
import { AiLogAnalyzer, InvalidAiLogAnalysis } from "./ai-log-analysis.js";
import { HttpZentaoBugsClient, ZentaoProductResolutionError } from "./client.js";
import { DingTalkLogSubmissionNotifier, DingTalkLogSubmissionUserDirectory } from "./dingtalk-webhook.js";
import { InvalidZentaoBugInput } from "./payload.js";
import { ZentaoBugsEventsService } from "./service.js";
import { InvalidLogSubmission, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_LOG_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES } from "./submission-payload.js";
import { FileLogSubmissionRepository } from "./submission-repository.js";
import { LogSubmissionConflict, ZentaoBugSubmissionService } from "./submission-service.js";
import { submissionBugRequest } from "./submission-bug.js";
import type { ZentaoBugAttachment, ZentaoBugAttachmentResult, ZentaoBugCreateInput,
  ZentaoBugCreateResult, ZentaoBugsClient, ZentaoBugCreateWithAttachmentResult,
  LogSubmissionOutcome } from "./types.js";

const MAX_CREATE_BODY_BYTES = 256 * 1024;
const MAX_SUBMISSION_BODY_BYTES = Math.ceil(MAX_TOTAL_ATTACHMENT_BYTES * 4 / 3) + 2 * 1024 * 1024;

class RequestBodyTooLarge extends Error {}
class UnsupportedMediaType extends Error {}

class MockZentaoBugsClient implements ZentaoBugsClient {
  private nextId = 900_000;

  bugViewUrl(bugId: number): string {
    return `http://127.0.0.1/mock/bug-view-${bugId}.html`;
  }

  async resolveCurrentUser(): Promise<{ account: string; name: string }> {
    return { account: "mock-user", name: "Mock User" };
  }

  async resolveProduct(_prompt: string): Promise<{ id: number; name: string }> {
    return { id: 1, name: "Mock product" };
  }

  async resolveAssignee(name: string): Promise<{ account: string; name: string }> {
    return { account: "mock-user", name };
  }

  async createBug(_input: ZentaoBugCreateInput, _token: string): Promise<ZentaoBugCreateResult> {
    return { created: true, bugId: ++this.nextId };
  }

  async createBugWithFiles(_input: ZentaoBugCreateInput, attachments: ZentaoBugAttachment[],
    _token: string): Promise<ZentaoBugCreateWithAttachmentResult> {
    return { created: true, bugId: ++this.nextId,
      attachments: attachments.map(file => ({ attached: true, fileName: file.fileName, fileId: ++this.nextId })) };
  }

  async attachFiles(_bugId: number, attachments: ZentaoBugAttachment[],
    _token: string): Promise<ZentaoBugAttachmentResult[]> {
    return attachments.map(file => ({ attached: true, fileName: file.fileName, fileId: ++this.nextId }));
  }
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > limit) throw new RequestBodyTooLarge();
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function parseJson(value: Buffer, invalid: Error): unknown {
  if (!value.length) throw invalid;
  try { return JSON.parse(value.toString("utf8")); }
  catch { throw invalid; }
}

function contentType(request: IncomingMessage): string {
  return request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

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
  const allowed = new Set(["file", "category", "files[]", "categories[]", "submissionId", "token", "productID",
    "submissionSource", "prompt", "assignedTo", "type", "project", "execution", "severity", "pri", "story"]);
  if ([...form.keys()].some(key => !allowed.has(key))) throw new InvalidLogSubmission("body");
  const legacyFiles = form.getAll("file");
  const files = form.getAll("files[]");
  if (legacyFiles.length && files.length) throw new InvalidLogSubmission("files[]");
  const selected = files.length ? files : legacyFiles;
  if (!selected.length || selected.length > MAX_ATTACHMENTS || selected.some(file => !(file instanceof File))) {
    throw new InvalidLogSubmission("files[]");
  }
  let categories: string[];
  if (files.length) {
    categories = formStrings(form, "categories[]");
    if (categories.length !== files.length || form.getAll("category").length) {
      throw new InvalidLogSubmission("categories[]");
    }
  } else {
    if (legacyFiles.length !== 1 || form.getAll("categories[]").length) throw new InvalidLogSubmission("file");
    categories = [formString(form, "category") ?? "log"];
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
    attachments.push({ category, fileName: file.name, ...(file.type ? { mediaType: file.type } : {}),
      contentBase64: bytes.toString("base64") });
  }
  const result: Record<string, unknown> = { attachments };
  for (const field of ["submissionId", "submissionSource", "prompt", "token", "assignedTo", "type"] as const) {
    const value = formString(form, field);
    if (value !== undefined) result[field] = value;
  }
  for (const field of ["productID", "project", "execution", "severity", "pri", "story"] as const) {
    const value = formInteger(form, field);
    if (value !== undefined) result[field] = value;
  }
  return result;
}

async function submissionBody(request: IncomingMessage): Promise<unknown> {
  const header = request.headers["content-type"] ?? "";
  const type = contentType(request);
  const raw = await readBody(request, MAX_SUBMISSION_BODY_BYTES);
  if (type === "application/json") return parseJson(raw, new InvalidLogSubmission("body"));
  if (type === "multipart/form-data") return multipartSubmission(raw, Array.isArray(header) ? header[0] ?? "" : header);
  throw new UnsupportedMediaType();
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

const upstreamUrl = process.env.ZENTAO_BUGS_URL?.trim();
const mock = !upstreamUrl;
const client = mock ? new MockZentaoBugsClient() : new HttpZentaoBugsClient({ url: upstreamUrl! });
const createService = new ZentaoBugsEventsService(client);
const storageDirectory = resolve(process.env.ZENTAO_BUGS_SUBMISSION_DIR?.trim() || ".artifacts/zentao-bugs-events");
const submissionRepository = new FileLogSubmissionRepository(storageDirectory);
const submissionTokens = new Map<string, string>();
const debugTokenFile = join(storageDirectory, ".env.debug-token");

async function retainDebugToken(submissionId: string, token: string): Promise<void> {
  await mkdir(storageDirectory, { recursive: true });
  const encoded = Buffer.from(token, "utf8").toString("base64");
  await writeFile(debugTokenFile, `RELAYHUB_DEBUG_ZENTAO_SUBMISSION_ID=${submissionId}\n`
    + `RELAYHUB_DEBUG_ZENTAO_TOKEN_BASE64=${encoded}\n`, { encoding: "utf8", mode: 0o600 });
  submissionTokens.clear();
  submissionTokens.set(submissionId, token);
}

function debugCredentials(input: unknown): { submissionId: string; token: string } | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const value = input as { submissionId?: unknown; token?: unknown };
  if (typeof value.token !== "string") return undefined;
  const token = value.token.trim();
  if (!token || token.length > 8_192 || /[\r\n\u0000]/.test(token)) return undefined;
  const submissionId = typeof value.submissionId === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value.submissionId)
    ? value.submissionId : "latest-debug-request";
  return { submissionId, token };
}

async function restoreDebugToken(): Promise<void> {
  let content: string;
  try { content = await readFile(debugTokenFile, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error("Debug ZenTao token could not be restored");
  }
  const values = new Map(content.trim().split(/\r?\n/).map(line => {
    const separator = line.indexOf("=");
    return separator < 1 ? [line, ""] : [line.slice(0, separator), line.slice(separator + 1)];
  }));
  const submissionId = values.get("RELAYHUB_DEBUG_ZENTAO_SUBMISSION_ID") ?? "";
  const encoded = values.get("RELAYHUB_DEBUG_ZENTAO_TOKEN_BASE64") ?? "";
  const token = Buffer.from(encoded, "base64").toString("utf8");
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(submissionId) || !encoded || Buffer.from(token, "utf8").toString("base64") !== encoded
    || !token.trim() || token.length > 8_192 || /[\r\n]/.test(token)) {
    throw new Error("Debug ZenTao token file is invalid");
  }
  submissionTokens.set(submissionId, token);
}

await restoreDebugToken();
const aiConfig = loadAiConfig();
const aiService = new AiService(aiConfig, [new ResponsesAdapter(aiConfig), new ChatCompletionsAdapter(aiConfig)]);
const analyzer = new AiLogAnalyzer((input, signal) => aiService.generate(input, signal), aiConfig.maxInputChars,
  Math.min(aiConfig.maxOutputTokens, 2_048));
const notificationWebhookUrl = process.env.ZENTAO_BUGS_NOTIFY_WEBHOOK_URL?.trim();
const contactMcpUrl = process.env.DINGTALK_CONTACT_MCP_URL?.trim();
if (notificationWebhookUrl && !contactMcpUrl) {
  throw new Error("ZENTAO_BUGS_NOTIFY_WEBHOOK_URL requires DINGTALK_CONTACT_MCP_URL");
}
const notifier = notificationWebhookUrl ? new DingTalkLogSubmissionNotifier(notificationWebhookUrl) : undefined;
const userDirectory = contactMcpUrl ? new DingTalkLogSubmissionUserDirectory(contactMcpUrl) : undefined;
const submissionService = new ZentaoBugSubmissionService(submissionRepository, analyzer, client, notifier, userDirectory);
const port = Number(process.env.ZENTAO_BUGS_DEBUG_PORT ?? "8011");
if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error("ZENTAO_BUGS_DEBUG_PORT must be a valid port");
const host = process.env.ZENTAO_BUGS_DEBUG_HOST?.trim() || "127.0.0.1";
if (!host || /[\r\n\u0000]/.test(host)) throw new Error("ZENTAO_BUGS_DEBUG_HOST must be a valid host");

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (request.method === "GET" && url.pathname === "/health") {
    json(response, 200, { status: "ok", mode: mock ? "mock" : "zentao", submissions: await submissionService.count(),
      pendingSubmissions: submissionService.pendingCount(), debugTokenRetained: submissionTokens.size === 1,
      ai: aiService.status() });
    return;
  }
  const attachMatch = /^\/api\/v1\/zentao-bugs-events\/submissions\/([A-Za-z0-9._:-]{1,128})\/attach\/(\d+)$/.exec(url.pathname);
  if (request.method === "POST" && attachMatch?.[1] && attachMatch[2]) {
    const submissionId = attachMatch[1];
    const bugId = Number(attachMatch[2]);
    try {
      const record = await submissionRepository.read(submissionId);
      const token = submissionTokens.get(submissionId);
      if (!record) { json(response, 404, { error: "submission not found" }); return; }
      if (record.source.submissionSource === "ai_one_click") {
        json(response, 409, { error: "AI one-click submission cannot use the manual attachment endpoint" }); return;
      }
      if (!token) { json(response, 409, { error: "submission token unavailable; resend the original submission" }); return; }
      const attachments = await createService.attach(bugId, record.attachments, token);
      json(response, 201, { submissionId, ...(record.source.submissionSource
        ? { submissionSource: record.source.submissionSource } : {}), bugId, attachments, mock });
    } catch (error) {
      console.error(JSON.stringify({ event: "zentao-bugs-events.attachment-failed",
        error: error instanceof Error ? error.message : "attachment failed" }));
      json(response, 502, { error: "ZenTao BUG attachment unavailable" });
    }
    return;
  }
  const createMatch = /^\/api\/v1\/zentao-bugs-events\/submissions\/([A-Za-z0-9._:-]{1,128})\/create$/.exec(url.pathname);
  if (request.method === "POST" && createMatch?.[1]) {
    const submissionId = createMatch[1];
    try {
      const record = await submissionRepository.read(submissionId);
      const token = submissionTokens.get(submissionId);
      if (!record) { json(response, 404, { error: "submission not found" }); return; }
      if (!token) { json(response, 409, { error: "submission token unavailable; resend the original submission" }); return; }
      if (record.outcome?.action === "notify_dingtalk") {
        json(response, 409, { submissionId, submissionSource: record.source.submissionSource,
          outcome: record.outcome });
        return;
      }
      const existing = record.outcome?.action === "create_bug" ? record.outcome : undefined;
      let created: Extract<LogSubmissionOutcome, { action: "create_bug" }>;
      if (existing) created = existing;
      else {
        const value = await createService.createWithFiles(await submissionBugRequest(record, token, client),
          record.attachments);
        created = { action: "create_bug", title: record.analysis!.title, bugId: value.bugId,
          bugUrl: client.bugViewUrl(value.bugId), attachments: value.attachments,
          ...(value.richText ? { richText: value.richText } : {}) };
      }
      if (!existing) await submissionRepository.replace({ ...record, outcome: created });
      json(response, 201, { submissionId, ...(record.source.submissionSource
        ? { submissionSource: record.source.submissionSource } : {}), created: true, bugId: created.bugId,
        bugUrl: created.bugUrl, title: created.title, attachments: created.attachments,
        ...(created.richText ? { richText: created.richText } : {}), mock });
    } catch (error) {
      if (error instanceof InvalidZentaoBugInput) {
        json(response, 400, { error: `Invalid ZenTao BUG request field: ${error.field}` });
      } else if (error instanceof Error && error.message === "analysis unavailable") {
        json(response, 409, { error: "submission analysis unavailable" });
      } else {
        console.error(JSON.stringify({ event: "zentao-bugs-events.creation-failed",
          error: error instanceof Error ? error.message : "creation failed" }));
        json(response, 502, { error: "ZenTao BUG creation unavailable" });
      }
    }
    return;
  }
  const analyzeMatch = /^\/api\/v1\/zentao-bugs-events\/submissions\/([A-Za-z0-9._:-]{1,128})\/analyze$/.exec(url.pathname);
  if (request.method === "POST" && analyzeMatch?.[1]) {
    try {
      const result = await submissionService.reanalyze(analyzeMatch[1]);
      json(response, result ? 200 : 404, result ?? { error: "submission not found" });
    } catch (error) {
      console.error(JSON.stringify({ event: "zentao-bugs-events.analysis-failed",
        error: error instanceof Error ? error.message : "analysis failed" }));
      json(response, error instanceof AiError || error instanceof InvalidAiLogAnalysis ? 502 : 500,
        { error: error instanceof AiError || error instanceof InvalidAiLogAnalysis
          ? "AI log analysis unavailable" : "Log submission unavailable" });
    }
    return;
  }
  if (request.method === "GET" && url.pathname.startsWith("/api/v1/zentao-bugs-events/submissions/")) {
    const submissionId = url.pathname.slice("/api/v1/zentao-bugs-events/submissions/".length);
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(submissionId)) { json(response, 404, { error: "not found" }); return; }
    const record = await submissionService.read(submissionId);
    json(response, record ? 200 : 404, record ?? { error: "submission not found" });
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/v1/zentao-bugs-events/submissions") {
    try {
      const input = await submissionBody(request);
      const credentials = debugCredentials(input);
      if (credentials) await retainDebugToken(credentials.submissionId, credentials.token);
      const result = await submissionService.submit(input);
      if (credentials && credentials.submissionId !== result.submissionId) {
        await retainDebugToken(result.submissionId, credentials.token);
      }
      json(response, result.status === "queued" || result.status === "analyzing"
        || result.status === "creating_bug" ? 202 : 200, result);
    } catch (error) {
      if (error instanceof RequestBodyTooLarge) json(response, 413, { error: "request body exceeds 11 MiB" });
      else if (error instanceof UnsupportedMediaType) json(response, 415, { error: "use application/json or multipart/form-data" });
      else if (error instanceof InvalidLogSubmission) {
        json(response, 400, { error: `Invalid log submission field: ${error.field}` });
      } else if (error instanceof LogSubmissionConflict) {
        json(response, 409, { error: "submissionId already exists with different input" });
      } else if (error instanceof ZentaoProductResolutionError) {
        json(response, error.code === "unmatched" ? 422 : error.code === "unauthorized" ? 401 : 502,
          { error: error.code === "unmatched" ? "prompt does not uniquely match a ZenTao product"
            : error.code === "unauthorized" ? "ZenTao request token rejected" : "ZenTao product lookup unavailable" });
      } else if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
        console.error(JSON.stringify({ event: "zentao-bugs-events.analysis-failed", error: error.message }));
        json(response, 502, { error: "AI log analysis unavailable" });
      } else {
        console.error(JSON.stringify({ event: "zentao-bugs-events.submission-failed",
          error: error instanceof Error ? error.message : "submission failed" }));
        json(response, 500, { error: "Log submission unavailable" });
      }
    }
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/v1/zentao-bugs-events") {
    try {
      const input = parseJson(await readBody(request, MAX_CREATE_BODY_BYTES), new InvalidZentaoBugInput("body"));
      json(response, 201, { ...await createService.create(input), mock });
    } catch (error) {
      if (error instanceof RequestBodyTooLarge) json(response, 413, { error: "request body exceeds 256 KiB" });
      else if (error instanceof InvalidZentaoBugInput) {
        json(response, 400, { error: `Invalid ZenTao BUG request field: ${error.field}` });
      } else json(response, 502, { error: "ZenTao BUG creation unavailable" });
    }
    return;
  }
  json(response, 404, { error: "not found" });
});

server.listen(port, host, () => {
  const address = server.address() as AddressInfo;
  console.log(JSON.stringify({ event: "zentao-bugs-events.debug-ready", mode: mock ? "mock" : "zentao",
    host, port: address.port }));
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { server.close(() => { void submissionService.close()
    .finally(() => aiService.close()).finally(() => process.exit(0)); }); });
}
