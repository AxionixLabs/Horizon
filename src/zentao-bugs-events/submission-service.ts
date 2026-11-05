import { createHash, randomUUID } from "node:crypto";
import { AI_IMAGE_MEDIA_TYPES, MAX_AI_IMAGE_BYTES, MAX_AI_IMAGES, type AiImageMediaType } from "../ai/types.js";
import { DeterministicLogAnalyzer, sanitizeLogContent, type LogAnalyzer } from "./log-analysis.js";
import { parseZentaoBugCreateInput } from "./payload.js";
import { submissionBugRequest } from "./submission-bug.js";
import { classifySubmissionFailure, unknownOutcomeFailure } from "./submission-failure.js";
import { InvalidLogSubmission, parseLogSubmission } from "./submission-payload.js";
import type { LogAnalysisDraft, LogAnalysisSnapshot, LogSubmissionNotifier, LogSubmissionOutcome, LogSubmissionRecord, LogSubmissionResult,
  LogSubmissionUserDirectory, ZentaoBugAttachment, ZentaoBugsClient, ZentaoBugSourceContext } from "./types.js";
import { InMemoryLogSubmissionRepository, type LogSubmissionRepository } from "./submission-repository.js";

export class LogSubmissionConflict extends Error {
  constructor(readonly submissionId: string) {
    super(`Log submission '${submissionId}' already exists with different input`);
  }
}

export class LogSubmissionPrerequisiteError extends Error {
  constructor(readonly code: "not_found" | "not_ready" | "not_reviewable") {
    super(`Previous AI submission is ${code.replace("_", " ")}`);
  }
}

function sourceFrom(parsed: ReturnType<typeof parseLogSubmission>, product?: { id: number; name: string }): ZentaoBugSourceContext {
  return {
    ...(product ? { productID: product.id, productName: product.name }
      : parsed.productID === undefined ? {} : { productID: parsed.productID }),
    submissionSource: parsed.submissionSource,
    ...(parsed.assignedTo ? { assignedTo: parsed.assignedTo } : {}),
    severity: parsed.severity,
    pri: parsed.pri,
  };
}

function normalize(record: LogSubmissionRecord): LogSubmissionRecord {
  // Records written before async analysis did not have an explicit status.
  let normalized = !record.status ? { ...record, status: record.analysis ? "analyzed" as const : "queued" as const } : record;
  if (normalized.analysis) {
    const pri = Number.isSafeInteger(normalized.analysis.pri) && normalized.analysis.pri >= 1 && normalized.analysis.pri <= 4
      ? normalized.analysis.pri : 3;
    const severity = Number.isSafeInteger(normalized.analysis.severity) && normalized.analysis.severity >= 1
      && normalized.analysis.severity <= 4 ? normalized.analysis.severity : 3;
    if (pri !== normalized.analysis.pri || severity !== normalized.analysis.severity) {
      normalized = { ...normalized, analysis: { ...normalized.analysis, pri, severity } };
    }
  }
  if (normalized.outcome?.action === "notify_dingtalk" && !Array.isArray(normalized.outcome.steps)) {
    normalized = { ...normalized, outcome: { ...normalized.outcome, steps: normalized.analysis?.steps ?? [] } };
  }
  return normalized;
}

function result(value: LogSubmissionRecord, duplicate: boolean): LogSubmissionResult {
  const record = normalize(value);
  return {
    submissionId: record.submissionId,
    ...(record.previousSubmissionId ? { previousSubmissionId: record.previousSubmissionId } : {}),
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
    ...(record.failure ? { failure: record.failure } : {}),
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

function submissionHash(attachments: LogSubmissionRecord["attachments"], prompt?: { content: string },
  previousSubmissionId?: string): string {
  const hash = createHash("sha256");
  if (previousSubmissionId) hash.update("previous\0", "utf8").update(previousSubmissionId, "utf8").update("\0", "utf8");
  if (prompt) hash.update("prompt\0", "utf8").update(prompt.content, "utf8").update("\0", "utf8");
  for (const attachment of attachments) {
    hash.update(attachment.category, "utf8").update("\0").update(attachment.role ?? "", "utf8").update("\0")
      .update(attachment.fileName, "utf8").update("\0")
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
  const submissionSource = record.source.submissionSource ?? "manual_review";
  const referenceImages: NonNullable<Parameters<LogAnalyzer["analyze"]>[2]["referenceImages"]> = [];
  const referenceImageWarnings: string[] = [];
  let referenceImageBytes = 0;
  const visualAttachments = submissionSource === "ai_one_click"
    ? record.attachments.filter(file => file.role === "reference_image") : [];
  for (const attachment of visualAttachments) {
    if (!AI_IMAGE_MEDIA_TYPES.includes(attachment.mediaType as AiImageMediaType)) {
      referenceImageWarnings.push(`参考图片 ${attachment.fileName} 不是 PNG/JPEG，未交给模型分析。`);
      continue;
    }
    const bytes = Buffer.from(attachment.contentBase64, "base64").length;
    if (referenceImages.length >= MAX_AI_IMAGES) {
      referenceImageWarnings.push(`参考图片 ${attachment.fileName} 超出最多 ${MAX_AI_IMAGES} 张的视觉分析限制，未交给模型分析。`);
      continue;
    }
    if (referenceImageBytes + bytes > MAX_AI_IMAGE_BYTES) {
      referenceImageWarnings.push(`参考图片 ${attachment.fileName} 超出视觉分析 ${MAX_AI_IMAGE_BYTES / 1024 / 1024} MiB 总大小限制，未交给模型分析。`);
      continue;
    }
    referenceImageBytes += bytes;
    referenceImages.push({ fileName: attachment.fileName, mediaType: attachment.mediaType as AiImageMediaType,
      contentBase64: attachment.contentBase64 });
  }
  return { submissionSource,
    ...(record.source.assignedTo ? { assignedTo: record.source.assignedTo } : {}),
    ...(record.prompt ? { prompt: record.prompt } : {}),
    ...(record.previousAnalysis ? { previousAnalysis: record.previousAnalysis } : {}),
    ...(referenceImages.length ? { referenceImages } : {}),
    ...(referenceImageWarnings.length ? { referenceImageWarnings } : {}) };
}

function analysisSnapshot(analysis: LogAnalysisDraft): LogAnalysisSnapshot {
  return { title: analysis.title, pri: analysis.pri, severity: analysis.severity,
    summary: analysis.summary, steps: analysis.steps,
    actualResult: analysis.actualResult, expectedResult: analysis.expectedResult,
    suspectedCause: analysis.suspectedCause, ...(analysis.assignedTo ? { assignedTo: analysis.assignedTo } : {}),
    applicationProbability: analysis.applicationAttribution.probability,
    applicationAttributionReason: analysis.applicationAttribution.reason,
    competingCauses: analysis.applicationAttribution.competingCauses, warnings: analysis.warnings };
}

function sameInput(record: LogSubmissionRecord, sha256: string, source: ZentaoBugSourceContext): boolean {
  const productIsDerived = record.source.submissionSource === "ai_one_click" || Boolean(record.previousSubmissionId)
    || Boolean(record.prompt);
  const submittedSource = (value: ZentaoBugSourceContext) => {
    const { type: _type, project: _project, execution: _execution, story: _story, ...supportedSource } = value;
    if (!productIsDerived) return supportedSource;
    const { productID: _productID, productName: _productName, ...inputSource } = supportedSource;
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
    const sha256 = submissionHash(attachments, parsed.prompt, parsed.previousSubmissionId);
    let source = sourceFrom(parsed);
    let resolvedPrompt: LogSubmissionRecord["prompt"];
    let previousAnalysis: LogAnalysisSnapshot | undefined;
    const existing = await this.repository.read(submissionId);
    if (existing) {
      const normalized = normalize(existing);
      if (!sameInput(normalized, sha256, source)) throw new LogSubmissionConflict(submissionId);
      this.resumeIfPending(normalized, parsed.token);
      return result(normalized, true);
    }
    if (parsed.previousSubmissionId) {
      const storedPrevious = await this.repository.read(parsed.previousSubmissionId!);
      if (!storedPrevious) throw new LogSubmissionPrerequisiteError("not_found");
      const previous = normalize(storedPrevious);
      if (previous.status !== "analyzed" || !previous.analysis) throw new LogSubmissionPrerequisiteError("not_ready");
      if (previous.source.submissionSource !== "ai_one_click" || previous.outcome?.action !== "notify_dingtalk"
        || !previous.source.productID || !previous.source.productName || !parsed.prompt) {
        throw new LogSubmissionPrerequisiteError("not_reviewable");
      }
      if (parsed.productID !== undefined && parsed.productID !== previous.source.productID) {
        throw new InvalidLogSubmission("productID");
      }
      source = sourceFrom(parsed, { id: previous.source.productID, name: previous.source.productName });
      resolvedPrompt = { ...parsed.prompt, targetApplication: previous.source.productName };
      previousAnalysis = analysisSnapshot(previous.analysis);
    } else if (parsed.prompt) {
      if (!this.workflowClient) throw new Error("ZenTao product resolver unavailable");
      const product = await this.workflowClient.resolveProduct(parsed.prompt.content, parsed.token,
        signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal);
      if (parsed.productID !== undefined && parsed.productID !== product.id) throw new InvalidLogSubmission("productID");
      source = sourceFrom(parsed, product);
      resolvedPrompt = { ...parsed.prompt, targetApplication: product.name };
    }
    const record: LogSubmissionRecord = {
      submissionId,
      ...(parsed.previousSubmissionId ? { previousSubmissionId: parsed.previousSubmissionId } : {}),
      receivedAt: new Date().toISOString(),
      sha256,
      source,
      ...(resolvedPrompt ? { prompt: resolvedPrompt } : {}),
      ...(previousAnalysis ? { previousAnalysis } : {}),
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
      ? { action: "notify_dingtalk" as const, reason: this.notificationReason(record), steps: analysis.steps } : undefined;
    const updated: LogSubmissionRecord = { ...record, status: "analyzed", analysis, outcome,
      completedAt: new Date().toISOString(), error: undefined, failure: undefined };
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
      this.schedule({ ...record, status: "queued", startedAt: undefined, completedAt: undefined,
        error: undefined, failure: undefined }, token);
    }
  }

  private schedule(record: LogSubmissionRecord, token?: string): void {
    if (this.tasks.has(record.submissionId) || this.shutdown.signal.aborted) return;
    const operation = this.run(record, token).catch(() => undefined).finally(() => { this.tasks.delete(record.submissionId); });
    this.tasks.set(record.submissionId, operation);
  }

  private notificationReason(record: LogSubmissionRecord): string {
    const rawApplication = record.prompt?.targetApplication ?? record.source.productName;
    const application = rawApplication?.replace(/[\r\n\u0000-\u001f]+/g, " ").trim();
    return application
      ? `指定应用${Array.from(application).slice(0, 100).join("")}在日志/截图/录屏中无法分析出有效缺陷，请补充说明`
      : "在日志/截图/录屏中无法分析出指定应用的有效缺陷，请补充说明";
  }

  private async notificationOutcome(record: LogSubmissionRecord, analysis: LogAnalysisDraft, token: string | undefined,
    signal?: AbortSignal): Promise<LogSubmissionOutcome> {
    const reason = this.notificationReason(record);
    let notification;
    if (this.notifier) {
      if (!token || !this.workflowClient || !this.userDirectory) throw new Error("Notification identity unavailable");
      const user = await this.workflowClient.resolveCurrentUser(token, signal);
      const userId = await this.userDirectory.resolveUserId(user.name, signal);
      notification = await this.notifier.notify({ title: analysis.title, reason, userId }, signal);
    }
    return { action: "notify_dingtalk", reason, steps: analysis.steps, ...(notification ? { notification } : {}) };
  }

  private async createOutcome(record: LogSubmissionRecord, analysis: LogAnalysisDraft, token: string,
    signal: AbortSignal): Promise<LogSubmissionOutcome> {
    if (!this.workflowClient) throw new Error("ZenTao submission workflow unavailable");
    const analyzed: LogSubmissionRecord = { ...record, status: "analyzed", analysis, outcome: undefined, error: undefined };
    const request = parseZentaoBugCreateInput(await submissionBugRequest(analyzed, token, this.workflowClient));
    const zentaoAttachments = record.attachments.filter(attachment => attachment.role !== "reference_image");
    const created = await this.workflowClient.createBugWithFiles(request.bug, zentaoAttachments, request.token, signal);
    return { action: "create_bug", title: analysis.title, bugId: created.bugId,
      bugUrl: this.workflowClient.bugViewUrl(created.bugId), attachments: created.attachments,
      ...(created.richText ? { richText: created.richText } : {}) };
  }

  private async run(record: LogSubmissionRecord, token?: string): Promise<void> {
    const analyzing: LogSubmissionRecord = { ...record, status: "analyzing", startedAt: new Date().toISOString(),
      completedAt: undefined, analysis: undefined, outcome: undefined, error: undefined, failure: undefined };
    await this.repository.replace(analyzing);
    let stage: "analysis" | "notification" | "creation" = "analysis";
    try {
      const analysisSource = analysisInput(analyzing);
      const analysis = await this.analyzer.analyze(analysisSource.content, analysisSource.fileName, analysisContext(analyzing),
        this.shutdown.signal);
      if (analysis.routing.action === "notify_dingtalk") {
        stage = "notification";
        const outcome = await this.notificationOutcome(analyzing, analysis, token, this.shutdown.signal);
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
    } catch (error) {
      if (this.shutdown.signal.aborted) {
        if (stage === "analysis") await this.repository.replace({ ...analyzing, status: "queued", startedAt: undefined });
        else {
          const failure = unknownOutcomeFailure(stage);
          await this.repository.replace({ ...analyzing, status: "failed", error: failure.message, failure,
            completedAt: new Date().toISOString() });
        }
        return;
      }
      const failure = classifySubmissionFailure(error, stage);
      await this.repository.replace({ ...analyzing, status: "failed",
        error: failure.message, failure,
        completedAt: new Date().toISOString() });
    }
  }
}
