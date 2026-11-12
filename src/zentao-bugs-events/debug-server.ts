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
import { classifySubmissionFailure, failureHttpStatus } from "./submission-failure.js";
import { InvalidLogSubmission } from "./submission-payload.js";
import { MAX_SUBMISSION_BODY_BYTES, parseLogSubmissionHttpBody,
  UnsupportedLogSubmissionMediaType } from "./http-payload.js";
import { FileLogSubmissionRepository, InvalidLogSubmissionRecord } from "./submission-repository.js";
import { LogSubmissionConflict, LogSubmissionDecisionConflict, LogSubmissionExpiredError, LogSubmissionPrerequisiteError,
  ZentaoBugSubmissionService } from "./submission-service.js";
import { submissionBugRequest } from "./submission-bug.js";
import type { ZentaoBugAttachment, ZentaoBugAttachmentResult, ZentaoBugCreateInput,
  ZentaoBugCreateResult, ZentaoBugsClient, ZentaoBugCreateWithAttachmentResult,
  LogSubmissionOutcome } from "./types.js";

const MAX_CREATE_BODY_BYTES = 256 * 1024;
class RequestBodyTooLarge extends Error {}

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
    const bugId = ++this.nextId;
    const visible: ZentaoBugAttachmentResult[] = [];
    const screenshotFileIds: number[] = [];
    for (const file of attachments) {
      const fileId = ++this.nextId;
      if (file.role === "defect_screenshot" || file.role === "expected_screenshot") screenshotFileIds.push(fileId);
      else visible.push({ attached: true, fileName: file.fileName, fileId,
        ...(file.role ? { role: file.role } : {}) });
    }
    return { created: true, bugId, attachments: visible,
      ...(screenshotFileIds.length ? { richText: { embedded: true, screenshotFileIds } } : {}) };
  }

  async attachFiles(_bugId: number, attachments: ZentaoBugAttachment[],
    _token: string): Promise<ZentaoBugAttachmentResult[]> {
    return attachments.map(file => ({ attached: true, fileName: file.fileName, fileId: ++this.nextId,
      ...(file.role ? { role: file.role } : {}) }));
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

async function submissionBody(request: IncomingMessage): Promise<unknown> {
  const raw = await readBody(request, MAX_SUBMISSION_BODY_BYTES);
  return parseLogSubmissionHttpBody(raw, request.headers["content-type"]);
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
  Math.min(aiConfig.maxOutputTokens, 2_048), diagnostic => console.error(JSON.stringify(diagnostic)));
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
  const startedAt = Date.now();
  response.once("finish", () => {
    console.log(JSON.stringify({ event: "zentao-bugs-events.debug-request", method: request.method ?? "UNKNOWN",
      path: url.pathname, status: response.statusCode, durationMs: Date.now() - startedAt }));
  });
  if (request.method === "GET" && url.pathname === "/health") {
    json(response, 200, { status: "ok", mode: mock ? "mock" : "zentao", submissions: await submissionService.count(),
      pendingSubmissions: submissionService.pendingCount(), debugTokenRetained: submissionTokens.size === 1,
      ai: aiService.status() });
    return;
  }
  if (request.method === "GET" && url.pathname === "/zentao-bugs-events/status") {
    json(response, 200, { enabled: true, mode: mock ? "mock" : "zentao",
      pending: submissionService.pendingCount(), submissions: await submissionService.count() });
    return;
  }
  const attachMatch = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/attach\/(\d+)$/.exec(url.pathname);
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
  const createMatch = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/create$/.exec(url.pathname);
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
      if (error instanceof InvalidLogSubmission) {
        json(response, 400, { error: error.message });
      } else if (error instanceof InvalidZentaoBugInput) {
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
  const analyzeMatch = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/analyze$/.exec(url.pathname);
  if (request.method === "POST" && analyzeMatch?.[1]) {
    try {
      const result = await submissionService.reanalyze(analyzeMatch[1]);
      json(response, result ? 200 : 404, result ?? { error: "submission not found" });
    } catch (error) {
      console.error(JSON.stringify({ event: "zentao-bugs-events.analysis-failed",
        error: error instanceof Error ? error.message : "analysis failed" }));
      if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
        const failure = classifySubmissionFailure(error, "analysis");
        json(response, failureHttpStatus(failure), { error: failure.message, failure });
      } else json(response, 500, { error: "Log submission unavailable" });
    }
    return;
  }
  const confirmMatch = /^\/submissions\/([A-Za-z0-9._:-]{1,128})\/confirm$/.exec(url.pathname);
  if (request.method === "POST" && confirmMatch?.[1]) {
    try {
      const body = parseJson(await readBody(request, MAX_CREATE_BODY_BYTES), new InvalidLogSubmission("body"));
      const credentials = debugCredentials(body);
      if (credentials) await retainDebugToken(credentials.submissionId, credentials.token);
      const value = await submissionService.confirm(confirmMatch[1], body);
      json(response, value ? 200 : 404, value ?? { error: "submission not found" });
    } catch (error) {
      if (error instanceof InvalidLogSubmission) json(response, 400, { error: error.message });
      else if (error instanceof LogSubmissionExpiredError) {
        json(response, 410, { error: "禅道分析数据已过期，需要重新发起", code: "analysis_expired" });
      } else if (error instanceof LogSubmissionDecisionConflict) {
        json(response, 409, { error: error.message, code: error.code });
      } else if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
        const failure = classifySubmissionFailure(error, "analysis");
        json(response, failureHttpStatus(failure), { error: failure.message, failure });
      } else {
        json(response, 502, { error: "ZenTao BUG creation unavailable" });
      }
    }
    return;
  }
  if (request.method === "GET" && url.pathname.startsWith("/submissions/")) {
    const submissionId = url.pathname.slice("/submissions/".length);
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(submissionId)) { json(response, 404, { error: "not found" }); return; }
    try {
      const record = await submissionService.read(submissionId);
      json(response, record ? 200 : 404, record ?? { error: "submission not found" });
    } catch (error) {
      console.error(JSON.stringify({ event: "zentao-bugs-events.submission-read-failed",
        error: error instanceof InvalidLogSubmissionRecord ? "invalid stored record" : "submission read failed" }));
      json(response, 500, { error: error instanceof InvalidLogSubmissionRecord
        ? "Log submission record unavailable" : "Log submission unavailable" });
    }
    return;
  }
  if (request.method === "POST" && url.pathname === "/submissions") {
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
      if (error instanceof RequestBodyTooLarge) json(response, 413, { error: "request body exceeds upload limit" });
      else if (error instanceof UnsupportedLogSubmissionMediaType) {
        json(response, 415, { error: "use application/json or multipart/form-data" });
      }
      else if (error instanceof InvalidLogSubmission) {
        console.warn(JSON.stringify({ event: "zentao-bugs-events.submission-rejected", field: error.field,
          contentType: request.headers["content-type"]?.split(";", 1)[0] ?? "missing" }));
        json(response, 400, { error: `Invalid log submission field: ${error.field}` });
      } else if (error instanceof LogSubmissionConflict) {
        json(response, 409, { error: "submissionId already exists with different input" });
      } else if (error instanceof LogSubmissionPrerequisiteError) {
        json(response, error.code === "not_found" ? 404 : 409,
          { error: error.code === "not_found" ? "previous AI submission not found"
            : error.code === "not_ready" ? "previous AI submission is not ready"
              : "previous submission is not available for manual review" });
      } else if (error instanceof ZentaoProductResolutionError) {
        json(response, error.code === "unmatched" ? 422 : error.code === "unauthorized" ? 401 : 502,
          { error: error.code === "unmatched" ? "prompt does not uniquely match a ZenTao product"
            : error.code === "unauthorized" ? "ZenTao request token rejected" : "ZenTao product lookup unavailable" });
      } else if (error instanceof AiError || error instanceof InvalidAiLogAnalysis) {
        console.error(JSON.stringify({ event: "zentao-bugs-events.analysis-failed", error: error.message }));
        const failure = classifySubmissionFailure(error, "analysis");
        json(response, failureHttpStatus(failure), { error: failure.message, failure });
      } else {
        console.error(JSON.stringify({ event: "zentao-bugs-events.submission-failed",
          error: error instanceof Error ? error.message : "submission failed" }));
        json(response, 500, { error: "Log submission unavailable" });
      }
    }
    return;
  }
  if (request.method === "POST" && url.pathname === "/create-bugs") {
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
