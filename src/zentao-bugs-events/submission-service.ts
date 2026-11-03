import { createHash, randomUUID } from "node:crypto";
import { DeterministicLogAnalyzer, sanitizeLogContent, type LogAnalyzer } from "./log-analysis.js";
import { parseZentaoBugCreateInput } from "./payload.js";
import { submissionBugRequest } from "./submission-bug.js";
import { parseLogSubmission } from "./submission-payload.js";
import type { LogAnalysisDraft, LogSubmissionNotifier, LogSubmissionOutcome, LogSubmissionRecord, LogSubmissionResult,
  LogSubmissionUserDirectory, ZentaoBugAttachment, ZentaoBugsClient, ZentaoBugSourceContext } from "./types.js";
import { InMemoryLogSubmissionRepository, type LogSubmissionRepository } from "./submission-repository.js";

export class LogSubmissionConflict extends Error {
  constructor(readonly submissionId: string) {
    super(`Log submission '${submissionId}' already exists with different input`);
  }
}

function sourceFrom(parsed: ReturnType<typeof parseLogSubmission>, product?: { id: number; name: string }): ZentaoBugSourceContext {
  return {
    ...(product ? { productID: product.id, productName: product.name }
      : parsed.productID === undefined ? {} : { productID: parsed.productID }),
    submissionSource: parsed.submissionSource,
    ...(parsed.assignedTo ? { assignedTo: parsed.assignedTo } : {}),
    ...(parsed.type ? { type: parsed.type } : {}),
    ...(parsed.project === undefined ? {} : { project: parsed.project }),
    ...(parsed.execution === undefined ? {} : { execution: parsed.execution }),
    severity: parsed.severity,
    pri: parsed.pri,
    ...(parsed.story === undefined ? {} : { story: parsed.story }),
  };
}

function normalize(record: LogSubmissionRecord): LogSubmissionRecord {
  // Records written before async analysis did not have an explicit status.
  if (!record.status) return { ...record, status: record.analysis ? "analyzed" : "queued" };
  return record;
}

function result(value: LogSubmissionRecord, duplicate: boolean): LogSubmissionResult {
  const record = normalize(value);
  return {
    submissionId: record.submissionId,
    ...(record.source.submissionSource ? { submissionSource: record.source.submissionSource } : {}),
    status: record.status,
    duplicate,
    sha256: record.sha256,
    ...(record.prompt ? { prompt: { targetApplication: record.prompt.targetApplication,
      openedBuild: record.prompt.openedBuild, sha256: record.prompt.sha256 } } : {}),
    ...(record.source.productID && record.source.productName
      ? { product: { id: record.source.productID, name: record.source.productName } } : {}),
    attachments: record.attachments.map(({ contentBase64: _contentBase64, ...attachment }) => attachment),
    receivedAt: record.receivedAt,
    ...(record.startedAt ? { startedAt: record.startedAt } : {}),
    ...(record.completedAt ? { completedAt: record.completedAt } : {}),
    ...(record.analysis ? { analysis: record.analysis } : {}),
    ...(record.outcome ? { outcome: record.outcome } : {}),
    ...(record.error ? { error: record.error } : {}),
  };
}

function storedAttachments(attachments: ZentaoBugAttachment[]): LogSubmissionRecord["attachments"] {
  return attachments.map(attachment => {
    const received = Buffer.from(attachment.contentBase64, "base64");
    const stored = attachment.category === "log"
      ? Buffer.from(sanitizeLogContent(received.toString("utf8")).content, "utf8") : received;
    return { ...attachment, contentBase64: stored.toString("base64"), size: stored.length,
      sha256: createHash("sha256").update(stored).digest("hex") };
  });
}

function submissionHash(attachments: LogSubmissionRecord["attachments"], prompt?: { content: string }): string {
  const hash = createHash("sha256");
  if (prompt) hash.update("prompt\0", "utf8").update(prompt.content, "utf8").update("\0", "utf8");
  for (const attachment of attachments) {
    hash.update(attachment.category, "utf8").update("\0").update(attachment.fileName, "utf8").update("\0")
      .update(attachment.mediaType, "utf8").update("\0").update(Buffer.from(attachment.contentBase64, "base64")).update("\0");
  }
  return hash.digest("hex");
}

function analysisInput(record: LogSubmissionRecord): { content: string; fileName: string } {
  const logs = record.attachments.filter(attachment => attachment.category === "log");
  const content = logs.length === 1 ? Buffer.from(logs[0]!.contentBase64, "base64").toString("utf8")
    : logs.map(attachment => `===== ${attachment.fileName} =====\n${Buffer.from(attachment.contentBase64, "base64").toString("utf8")}`)
      .join("\n\n");
  return { content, fileName: logs.map(attachment => attachment.fileName).join(", ") };
}

function analysisContext(record: LogSubmissionRecord) {
  return { submissionSource: record.source.submissionSource ?? "manual_review", ...(record.prompt ? { prompt: record.prompt } : {}) };
}

function sameInput(record: LogSubmissionRecord, sha256: string, source: ZentaoBugSourceContext): boolean {
  const submittedSource = (value: ZentaoBugSourceContext) => {
    if (value.submissionSource !== "ai_one_click") return value;
    const { productID: _productID, productName: _productName, ...inputSource } = value;
    return inputSource;
  };
  return record.sha256 === sha256 && JSON.stringify(submittedSource(record.source)) === JSON.stringify(submittedSource(source));
}

export class ZentaoBugSubmissionService {
  private readonly shutdown = new AbortController();
  private readonly tasks = new Map<string, Promise<void>>();

  constructor(private readonly repository: LogSubmissionRepository = new InMemoryLogSubmissionRepository(),
    private readonly analyzer: LogAnalyzer = new DeterministicLogAnalyzer(),
    private readonly workflowClient?: Pick<ZentaoBugsClient, "bugViewUrl" | "resolveCurrentUser" | "resolveProduct"
      | "resolveAssignee" | "createBugWithFiles">,
    private readonly notifier?: LogSubmissionNotifier,
    private readonly userDirectory?: LogSubmissionUserDirectory) {}

  async submit(input: unknown, signal?: AbortSignal): Promise<LogSubmissionResult> {
    signal?.throwIfAborted();
    if (this.shutdown.signal.aborted) throw this.shutdown.signal.reason;
    const parsed = parseLogSubmission(input);
    const submissionId = parsed.submissionId ?? randomUUID();
    const attachments = storedAttachments(parsed.attachments);
    const sha256 = submissionHash(attachments, parsed.prompt);
    let source = sourceFrom(parsed);
    let resolvedPrompt: LogSubmissionRecord["prompt"];
    const existing = await this.repository.read(submissionId);
    if (existing) {
      const normalized = normalize(existing);
      if (!sameInput(normalized, sha256, source)) throw new LogSubmissionConflict(submissionId);
      this.resumeIfPending(normalized, parsed.token);
      return result(normalized, true);
    }
    if (parsed.submissionSource === "ai_one_click") {
      if (!this.workflowClient || !parsed.prompt) throw new Error("ZenTao product resolver unavailable");
      const product = await this.workflowClient.resolveProduct(parsed.prompt.content, parsed.token,
        signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal);
      source = sourceFrom(parsed, product);
      resolvedPrompt = { ...parsed.prompt, targetApplication: product.name };
    }
    const record: LogSubmissionRecord = {
      submissionId,
      receivedAt: new Date().toISOString(),
      sha256,
      source,
      ...(resolvedPrompt ? { prompt: resolvedPrompt } : {}),
      attachments,
      status: "queued",
    };
    if (!await this.repository.save(record)) {
      const concurrent = await this.repository.read(submissionId);
      if (!concurrent || !sameInput(concurrent, sha256, source)) throw new LogSubmissionConflict(submissionId);
      const normalized = normalize(concurrent);
      this.resumeIfPending(normalized);
      return result(normalized, true);
    }
    this.schedule(record, parsed.token);
    return result(record, false);
  }

  async read(submissionId: string) {
    const stored = await this.repository.read(submissionId);
    if (!stored) return undefined;
    const record = normalize(stored);
    this.resumeIfPending(record);
    return result(record, false);
  }

  async reanalyze(submissionId: string, signal?: AbortSignal): Promise<LogSubmissionResult | undefined> {
    const stored = await this.repository.read(submissionId);
    if (!stored) return undefined;
    const record = normalize(stored);
    const analysisSource = analysisInput(record);
    const analysis = await this.analyzer.analyze(analysisSource.content, analysisSource.fileName, analysisContext(record),
      signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal);
    const outcome = analysis.routing.action === "notify_dingtalk"
      ? { action: "notify_dingtalk" as const, reason: this.notificationReason(analysis) } : undefined;
    const updated: LogSubmissionRecord = { ...record, status: "analyzed", analysis, outcome,
      completedAt: new Date().toISOString(), error: undefined };
    await this.repository.replace(updated);
    return result(updated, false);
  }

  count() { return this.repository.count(); }

  pendingCount() { return this.tasks.size; }

  async close(): Promise<void> {
    this.shutdown.abort();
    await Promise.allSettled(this.tasks.values());
  }

  private resumeIfPending(record: LogSubmissionRecord, token?: string): void {
    if ((record.status === "queued" || record.status === "analyzing") && (!this.workflowClient || token)) {
      this.schedule({ ...record, status: "queued", startedAt: undefined, completedAt: undefined, error: undefined }, token);
    }
  }

  private schedule(record: LogSubmissionRecord, token?: string): void {
    if (this.tasks.has(record.submissionId) || this.shutdown.signal.aborted) return;
    const operation = this.run(record, token).catch(() => undefined).finally(() => { this.tasks.delete(record.submissionId); });
    this.tasks.set(record.submissionId, operation);
  }

  private notificationReason(analysis: LogAnalysisDraft): string {
    return analysis.routing.reason.trim() || "指定应用归因未达到自动提单条件";
  }

  private async notificationOutcome(analysis: LogAnalysisDraft, token: string | undefined,
    signal?: AbortSignal): Promise<LogSubmissionOutcome> {
    const reason = this.notificationReason(analysis);
    let notification;
    if (this.notifier) {
      if (!token || !this.workflowClient || !this.userDirectory) throw new Error("Notification identity unavailable");
      const user = await this.workflowClient.resolveCurrentUser(token, signal);
      const userId = await this.userDirectory.resolveUserId(user.name, signal);
      notification = await this.notifier.notify({ title: analysis.title, reason, userId }, signal);
    }
    return { action: "notify_dingtalk", reason, ...(notification ? { notification } : {}) };
  }

  private async createOutcome(record: LogSubmissionRecord, analysis: LogAnalysisDraft, token: string,
    signal: AbortSignal): Promise<LogSubmissionOutcome> {
    if (!this.workflowClient) throw new Error("ZenTao submission workflow unavailable");
    const analyzed: LogSubmissionRecord = { ...record, status: "analyzed", analysis, outcome: undefined, error: undefined };
    const request = parseZentaoBugCreateInput(await submissionBugRequest(analyzed, token, this.workflowClient));
    const created = await this.workflowClient.createBugWithFiles(request.bug, record.attachments, request.token, signal);
    return { action: "create_bug", title: analysis.title, bugId: created.bugId,
      bugUrl: this.workflowClient.bugViewUrl(created.bugId), attachments: created.attachments,
      ...(created.richText ? { richText: created.richText } : {}) };
  }

  private async run(record: LogSubmissionRecord, token?: string): Promise<void> {
    const analyzing: LogSubmissionRecord = { ...record, status: "analyzing", startedAt: new Date().toISOString(),
      completedAt: undefined, analysis: undefined, outcome: undefined, error: undefined };
    await this.repository.replace(analyzing);
    let stage: "analysis" | "notification" | "creation" = "analysis";
    try {
      const analysisSource = analysisInput(analyzing);
      const analysis = await this.analyzer.analyze(analysisSource.content, analysisSource.fileName, analysisContext(analyzing),
        this.shutdown.signal);
      if (analysis.routing.action === "notify_dingtalk") {
        stage = "notification";
        const outcome = await this.notificationOutcome(analysis, token, this.shutdown.signal);
        await this.repository.replace({ ...analyzing, status: "analyzed", analysis,
          outcome, completedAt: new Date().toISOString() });
        return;
      }
      if (!this.workflowClient) {
        await this.repository.replace({ ...analyzing, status: "analyzed", analysis,
          completedAt: new Date().toISOString() });
        return;
      }
      stage = "creation";
      if (!token) throw new Error("ZenTao request token unavailable");
      await this.repository.replace({ ...analyzing, status: "creating_bug", analysis });
      const outcome = await this.createOutcome(analyzing, analysis, token, this.shutdown.signal);
      await this.repository.replace({ ...analyzing, status: "analyzed", analysis, outcome,
        completedAt: new Date().toISOString() });
    } catch {
      if (this.shutdown.signal.aborted) {
        await this.repository.replace(stage === "analysis"
          ? { ...analyzing, status: "queued", startedAt: undefined }
          : { ...analyzing, status: "failed", error: stage === "notification"
            ? "DingTalk notification outcome unknown" : "ZenTao BUG creation outcome unknown",
            completedAt: new Date().toISOString() });
        return;
      }
      await this.repository.replace({ ...analyzing, status: "failed",
        error: stage === "analysis" ? "AI log analysis unavailable" : stage === "notification"
          ? "DingTalk notification unavailable" : "ZenTao BUG creation unavailable",
        completedAt: new Date().toISOString() });
    }
  }
}
