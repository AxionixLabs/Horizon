import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { productByTemplateName, type ProjectDirectory, type TemplateDirectory } from "./projects.js";
import { AI_IMAGE_MEDIA_TYPES, MAX_AI_IMAGE_BYTES, MAX_AI_IMAGES, type AiImageMediaType } from "../ai/types.js";
import { DeterministicLogAnalyzer, sanitizeLogContent, type LogAnalyzer } from "./log-analysis.js";
import { parseZentaoBugCreateInput } from "./payload.js";
import { submissionBugRequest } from "./submission-bug.js";
import { InvalidLogSubmission, parseLogSubmission, parseLogSubmissionDecision } from "./submission-payload.js";
import type { LogAnalysisDraft, LogAnalysisSnapshot, LogSubmissionNotifier, LogSubmissionOutcome, LogSubmissionRecord, LogSubmissionResult,
  LogSubmissionUserDirectory, ZentaoBugAttachment, ZentaoBugsClient, ZentaoBugSourceContext } from "./types.js";
import { InMemoryLogSubmissionRepository, type LogSubmissionRepository } from "./submission-repository.js";
import { currentAttempt, SubmissionTasks, SubmissionRequestConflict,
  type SubmissionTaskContext, type SubmissionTaskOptions } from "./submission-tasks.js";
import { PLATFORM_SUBMISSION_LABEL, PLATFORM_SUBMISSION_PREFIX } from "../branding.js";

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

export class LogSubmissionExpiredError extends Error {
  constructor(readonly submissionId: string) {
    super("禅道分析数据已过期，需要重新发起");
  }
}

export class LogSubmissionDecisionConflict extends Error {
  constructor(readonly submissionId: string, readonly code: "not_confirmable" | "revision_mismatch") {
    super(code === "revision_mismatch"
      ? "The analysis revision is no longer current"
      : "The submission is not waiting for confirmation");
  }
}

const ANALYSIS_TTL_MS = 60 * 60 * 1000;

function sourceFrom(parsed: ReturnType<typeof parseLogSubmission>, product?: { id: number; name: string }): ZentaoBugSourceContext {
  return {
    ...(product ? { productID: product.id, productName: product.name }
      : parsed.productID === undefined ? {} : { productID: parsed.productID }),
    submissionSource: parsed.submissionSource,
    ...(parsed.os ? { os: parsed.os } : {}),
    ...(parsed.templateName ? { templateName: parsed.templateName } : {}),
    ...(parsed.templateId ? { templateId: parsed.templateId } : {}),
    ...(parsed.projectName ? { projectName: parsed.projectName } : {}),
    ...(parsed.assignedTo ? { assignedTo: parsed.assignedTo } : {}),
    severity: parsed.severity,
    pri: parsed.pri,
  };
}

function normalize(record: LogSubmissionRecord): LogSubmissionRecord {
  // Records written before async analysis did not have an explicit status.
  let normalized = !record.status ? { ...record, status: record.analysis ? "analyzed" as const : "queued" as const } : record;
  if (normalized.echo === undefined) normalized = { ...normalized, echo: true };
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
  if (normalized.echo !== false && normalized.analysis && !normalized.outcome && !normalized.decisionStatus) {
    const completedAt = normalized.completedAt ? Date.parse(normalized.completedAt) : NaN;
    const expiresAt = Number.isFinite(completedAt) ? new Date(completedAt + ANALYSIS_TTL_MS).toISOString()
      : new Date(Date.now() + ANALYSIS_TTL_MS).toISOString();
    normalized = { ...normalized, decisionStatus: "awaiting_confirmation", analysisRevision: 1,
      analysisExpiresAt: expiresAt };
  }
  if (normalized.outcome?.action === "create_bug" && normalized.decisionStatus !== "created") {
    normalized = { ...normalized, decisionStatus: "created" };
  }
  if (normalized.analysis && normalized.decisionStatus && normalized.analysisRevision === undefined) {
    normalized = { ...normalized, analysisRevision: 1 };
  }
  return normalized;
}

function result(value: LogSubmissionRecord, duplicate: boolean): LogSubmissionResult {
  const record = normalize(value);
  return {
    serverNow: new Date().toISOString(),
    ...(currentAttempt(record) ? { attemptId: currentAttempt(record)!.id,
      queueDeadlineAt: currentAttempt(record)!.queueDeadlineAt,
      ...(currentAttempt(record)!.executionDeadlineAt ? { executionDeadlineAt: currentAttempt(record)!.executionDeadlineAt } : {}) } : {}),
    ...(record.attempts ? { attempts: record.attempts.map(({ payload: _payload, owner: _owner, requestHash: _hash, ...attempt }) => attempt) } : {}),
    submissionId: record.submissionId,
    ...(record.previousSubmissionId ? { previousSubmissionId: record.previousSubmissionId } : {}),
    ...(record.source.submissionSource ? { submissionSource: record.source.submissionSource } : {}),
    status: record.status,
    echo: record.echo !== false,
    ...(record.source.os ? { os: record.source.os } : {}),
    ...(record.precondition ? { precondition: record.precondition } : {}),
    ...(record.decisionStatus ? { decisionStatus: record.decisionStatus } : {}),
    ...(record.analysisRevision !== undefined ? { analysisRevision: record.analysisRevision } : {}),
    ...(record.analysisExpiresAt ? { analysisExpiresAt: record.analysisExpiresAt } : {}),
    ...(record.editedAssignedTo ? { editedAssignedTo: record.editedAssignedTo } : {}),
    ...(record.editedSteps ? { editedSteps: record.editedSteps } : {}),
    ...(record.editedActualResult ? { editedActualResult: record.editedActualResult } : {}),
    ...(record.editedExpectedResult ? { editedExpectedResult: record.editedExpectedResult } : {}),
    duplicate,
    sha256: record.sha256,
    ...(record.source.templateName ? { templateName: record.source.templateName }
      : record.ticketTemplate ? { templateId: record.ticketTemplate.id } : {}),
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

export function analysisInput(record: LogSubmissionRecord): { content: string; fileName: string } {
  const logs = record.attachments.filter(attachment => attachment.category === "log");
  const content = logs.length === 1 ? Buffer.from(logs[0]!.contentBase64, "base64").toString("utf8")
    : logs.map(attachment => `===== ${attachment.fileName} =====\n${Buffer.from(attachment.contentBase64, "base64").toString("utf8")}`)
      .join("\n\n");
  return { content, fileName: logs.map(attachment => attachment.fileName).join(", ") };
}

export function analysisContext(record: LogSubmissionRecord, userRemark?: string, previousAnalysis?: LogAnalysisSnapshot) {
  const submissionSource = record.source.submissionSource ?? "manual_review";
  const referenceImages: NonNullable<Parameters<LogAnalyzer["analyze"]>[2]["referenceImages"]> = [];
  const referenceImageWarnings: string[] = [];
  let referenceImageBytes = 0;
  const visualAttachments = record.attachments.filter(file => file.role === "reference_image");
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
  return { submissionId: record.submissionId, submissionSource,
    ...(record.source.templateName ? { templateName: record.source.templateName } : {}),
    ...(record.ticketTemplate ? { ticketTemplate: record.ticketTemplate } : {}),
    ...(record.source.projectName ? { projectName: record.source.projectName } : {}),
    ...(record.source.assignedTo ? { assignedTo: record.source.assignedTo } : {}),
    ...(record.prompt ? { prompt: record.prompt } : {}),
    ...(userRemark ? { userRemark } : {}),
    ...((previousAnalysis ?? record.previousAnalysis)
      ? { previousAnalysis: previousAnalysis ?? record.previousAnalysis } : {}),
    ...(referenceImages.length ? { referenceImages } : {}),
    ...(referenceImageWarnings.length ? { referenceImageWarnings } : {}) };
}

function expired(record: LogSubmissionRecord, now = Date.now()): LogSubmissionRecord {
  if (record.decisionStatus !== "awaiting_confirmation" || !record.analysisExpiresAt) return record;
  const expiresAt = Date.parse(record.analysisExpiresAt);
  return Number.isFinite(expiresAt) && expiresAt <= now ? { ...record, decisionStatus: "expired" } : record;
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

function sameInput(record: LogSubmissionRecord, sha256: string, source: ZentaoBugSourceContext,
  precondition: LogSubmissionRecord["precondition"]): boolean {
  const productIsDerived = record.source.submissionSource === "ai_one_click" || Boolean(record.previousSubmissionId)
    || Boolean(record.prompt);
  const submittedSource = (value: ZentaoBugSourceContext) => {
    const { type: _type, project: _project, execution: _execution, story: _story, ...supportedSource } = value;
    if (!productIsDerived) return supportedSource;
    const { productID: _productID, productName: _productName, ...inputSource } = supportedSource;
    // Linked submissions inherit the original selection; it was not sent by the caller.
    if (record.previousSubmissionId) delete inputSource.templateName;
    return inputSource;
  };
  return record.sha256 === sha256 && isDeepStrictEqual(record.precondition ?? null, precondition ?? null)
    && isDeepStrictEqual(submittedSource(record.source), submittedSource(source));
}

export class ZentaoBugSubmissionService {
  private readonly shutdown = new AbortController();
  readonly tasks: SubmissionTasks;

  constructor(private readonly repository: LogSubmissionRepository = new InMemoryLogSubmissionRepository(),
    private readonly analyzer: LogAnalyzer = new DeterministicLogAnalyzer(),
    private readonly workflowClient?: Pick<ZentaoBugsClient, "bugViewUrl" | "resolveCurrentUser" | "resolveProduct"
      | "listProducts" | "resolveAssignee" | "createBugWithFiles" | "findCreatedBug">,
    private readonly notifier?: LogSubmissionNotifier,
    private readonly userDirectory?: LogSubmissionUserDirectory,
    options: SubmissionTaskOptions = {}, private readonly directory?: ProjectDirectory,
    private readonly templates?: TemplateDirectory) {
    this.tasks = new SubmissionTasks(repository, context => this.execute(context), options);
  }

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
      if (!sameInput(normalized, sha256, source, parsed.precondition) || normalized.echo !== parsed.echo) {
        throw new LogSubmissionConflict(submissionId);
      }
      return result(normalized, true);
    }
    const lookupSignal = signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal;
    let ticketTemplate: LogSubmissionRecord["ticketTemplate"];
    let selected = parsed.projectName
      ? (await this.directory?.(parsed.token, lookupSignal))?.find(item => item.name === parsed.projectName)?.product
      : undefined;
    if (parsed.projectName && !selected) throw new InvalidLogSubmission("projectName");
    if (parsed.templateId || parsed.templateName) {
      if (!this.templates) throw new Error("Template directory unavailable");
      const { templates: visible, products } = await this.templates(parsed.token, lookupSignal);
      if (parsed.templateId) {
        ticketTemplate = visible.find(item => item.enabled && item.id === parsed.templateId);
        if (!ticketTemplate) throw new InvalidLogSubmission("templateId");
      } else {
        // Check uniqueness across all visible products before checking the PC selection.
        const matches = visible.filter(item => item.enabled && item.name === parsed.templateName);
        const candidate = matches.length === 1 ? matches[0] : undefined;
        if (candidate && (!selected || selected.id === candidate.productID)) ticketTemplate = candidate;
      }
      if (ticketTemplate) selected ??= { id: ticketTemplate.productID, name: ticketTemplate.productName };
      if (!selected && parsed.templateName) selected = productByTemplateName(products, parsed.templateName);
    }
    if (parsed.previousSubmissionId) {
      const storedPrevious = await this.repository.read(parsed.previousSubmissionId!);
      if (!storedPrevious) throw new LogSubmissionPrerequisiteError("not_found");
      const previous = normalize(storedPrevious);
      if (previous.status !== "analyzed" || !previous.analysis) throw new LogSubmissionPrerequisiteError("not_ready");
      if (previous.source.submissionSource !== "ai_one_click"
        || !previous.source.productID || !previous.source.productName || !parsed.prompt) {
        throw new LogSubmissionPrerequisiteError("not_reviewable");
      }
      if (parsed.productID !== undefined && parsed.productID !== previous.source.productID) {
        throw new InvalidLogSubmission("productID");
      }
      if (selected && selected.id !== previous.source.productID) throw new InvalidLogSubmission("projectName");
      source = sourceFrom(parsed, { id: previous.source.productID, name: previous.source.productName });
      resolvedPrompt = { ...parsed.prompt, targetApplication: previous.source.productName };
      if (previous.source.templateName) {
        if (parsed.projectName) throw new InvalidLogSubmission("projectName");
        source.templateName = previous.source.templateName;
      }
      if (previous.ticketTemplate) {
        if (parsed.projectName) throw new InvalidLogSubmission("projectName");
        const visible = await this.workflowClient?.listProducts?.(parsed.token, lookupSignal);
        if (!visible?.some(product => product.id === previous.source.productID)) throw new InvalidLogSubmission("templateId");
        ticketTemplate = previous.ticketTemplate;
      }
      previousAnalysis = analysisSnapshot(previous.analysis);
    } else if (parsed.prompt) {
      if (!this.workflowClient) throw new Error("ZenTao product resolver unavailable");
      const product = selected ?? await this.workflowClient.resolveProduct(parsed.prompt.content, parsed.token, lookupSignal);
      if (parsed.productID !== undefined && parsed.productID !== product.id) throw new InvalidLogSubmission("productID");
      source = sourceFrom(parsed, product);
      resolvedPrompt = { ...parsed.prompt, targetApplication: product.name };
    }
    const record: LogSubmissionRecord = this.tasks.prepare({
      submissionId,
      ...(parsed.previousSubmissionId ? { previousSubmissionId: parsed.previousSubmissionId } : {}),
      receivedAt: new Date().toISOString(),
      sha256,
      source,
      ...(ticketTemplate ? { ticketTemplate } : {}),
      ...(resolvedPrompt ? { prompt: resolvedPrompt } : {}),
      ...(previousAnalysis ? { previousAnalysis } : {}),
      attachments,
      echo: parsed.echo,
      precondition: parsed.precondition ?? null,
      ...(parsed.submitter ? { submitter: parsed.submitter } : {}),
      status: "queued",
    }, "analyze", { token: parsed.token });
    if (!await this.repository.save(record)) {
      const concurrent = await this.repository.read(submissionId);
      if (!concurrent || !sameInput(concurrent, sha256, source, parsed.precondition) || normalize(concurrent).echo !== parsed.echo) {
        throw new LogSubmissionConflict(submissionId);
      }
      const normalized = normalize(concurrent);
      return result(normalized, true);
    }
    this.tasks.kick();
    return result(record, false);
  }

  async read(submissionId: string) {
    const stored = await this.repository.read(submissionId);
    if (!stored) return undefined;
    const record = expired(normalize(stored));
    if (record.decisionStatus === "expired" && stored.decisionStatus !== "expired") {
      await this.repository.compareAndSwap(record, stored.version ?? 0);
    }
    return result(record, false);
  }

  async reanalyze(submissionId: string, signal?: AbortSignal): Promise<LogSubmissionResult | undefined> {
    const stored = await this.repository.read(submissionId);
    if (!stored) return undefined;
    const record = normalize(stored);
    if (record.status !== "analyzed" || record.echo === false || record.decisionStatus === "created" || record.outcome?.action === "create_bug"
      || ["queued", "analyzing", "creating_bug"].includes(record.status)) {
      throw new LogSubmissionDecisionConflict(submissionId, "not_confirmable");
    }
    const next = this.tasks.prepare(record, "reanalyze", {});
    if (!await this.repository.compareAndSwap(next, record.version ?? 0)) {
      throw new LogSubmissionDecisionConflict(submissionId, "not_confirmable");
    }
    this.tasks.kick();
    return this.wait(submissionId, signal);
  }

  async confirm(submissionId: string, input: unknown, signal?: AbortSignal): Promise<LogSubmissionResult | undefined> {
    const decision = parseLogSubmissionDecision(input);
    const stored = await this.repository.read(submissionId);
    if (!stored) return undefined;
    const record = expired(normalize(stored));
    const requestHash = createHash("sha256").update(JSON.stringify({ ...decision, token: undefined })).digest("hex");
    const previous = record.attempts?.find(attempt => attempt.requestId === decision.requestId);
    if (previous) {
      if (previous.requestHash !== requestHash) throw new SubmissionRequestConflict();
      return result(record, true);
    }
    if (record.decisionStatus === "expired") {
      await this.repository.compareAndSwap(record, stored.version ?? 0);
      throw new LogSubmissionExpiredError(submissionId);
    }
    if (record.decisionStatus !== "awaiting_confirmation" || !record.analysis || record.status !== "analyzed") {
      throw new LogSubmissionDecisionConflict(submissionId, "not_confirmable");
    }
    if (record.analysisRevision !== decision.analysisRevision) {
      throw new LogSubmissionDecisionConflict(submissionId, "revision_mismatch");
    }
    const next = this.tasks.prepare({ ...record, lastDecisionRequestId: decision.requestId,
      ...(decision.action === "reanalyze" ? { decisionStatus: "reanalyzing" as const } : {}),
      ...(decision.assignedTo ? { editedAssignedTo: decision.assignedTo } : {}),
      editedPrecondition: decision.editedPrecondition,
      ...(decision.editedSteps ? { editedSteps: decision.editedSteps } : {}),
      ...(decision.editedActualResult ? { editedActualResult: decision.editedActualResult } : {}),
      ...(decision.editedExpectedResult ? { editedExpectedResult: decision.editedExpectedResult } : {}) },
    decision.action === "reanalyze" ? "reanalyze" : "create_bug", { token: decision.token, remark: decision.remark },
    decision.requestId, requestHash);
    if (!await this.repository.compareAndSwap(next, record.version ?? 0)) {
      const concurrent = await this.repository.read(submissionId);
      const attempt = concurrent?.attempts?.find(item => item.requestId === decision.requestId);
      if (attempt?.requestHash === requestHash) return result(concurrent!, true);
      throw new LogSubmissionDecisionConflict(submissionId, "not_confirmable");
    }
    this.tasks.kick();
    const completed = await this.wait(submissionId, signal);
    if (completed?.failure?.code === "invalid_submission_field") throw new InvalidLogSubmission(completed.failure.field!);
    return completed;
  }

  async retry(submissionId: string, input: unknown): Promise<LogSubmissionResult | undefined> {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidLogSubmission("body");
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(key => !["requestId", "token", "assignedTo"].includes(key))) throw new InvalidLogSubmission("body");
    if (typeof value.requestId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.requestId)) throw new InvalidLogSubmission("requestId");
    if (typeof value.token !== "string" || !value.token.trim() || value.token.length > 8192 || /[\r\n\u0000]/.test(value.token)) throw new InvalidLogSubmission("token");
    const assignedTo = value.assignedTo === undefined ? undefined : value.assignedTo;
    if (assignedTo !== undefined && (typeof assignedTo !== "string" || !assignedTo.trim()
      || assignedTo.length > 100 || /[\r\n\u0000]/.test(assignedTo))) throw new InvalidLogSubmission("assignedTo");
    for (let retries = 0; retries < 12; retries++) {
      const record = await this.repository.read(submissionId);
      if (!record) return undefined;
      const previous = record.attempts?.find(attempt => attempt.requestId === value.requestId);
      if (previous) {
        if (previous.requestHash !== "retry") throw new SubmissionRequestConflict();
        return result(record, true);
      }
      if (record.status !== "failed" || !record.failure?.retryable || (record.retryCount ?? 0) >= 3) {
        throw new LogSubmissionDecisionConflict(submissionId, "not_confirmable");
      }
      const assignmentRecovery = record.failure.code === "invalid_submission_field" && record.failure.field === "assignedTo";
      if (assignmentRecovery && assignedTo === undefined) throw new InvalidLogSubmission("assignedTo");
      const operation = assignmentRecovery ? "reanalyze"
        : record.creationKey ? "reconcile" : currentAttempt(record)?.operation ?? "analyze";
      const recovered = assignmentRecovery ? { ...record, editedAssignedTo: undefined, source: { ...record.source, assignedTo } } : record;
      const next = this.tasks.prepare({ ...recovered, retryCount: (record.retryCount ?? 0) + 1 }, operation,
        this.tasks.retryPayload(record, value.token), value.requestId, "retry");
      if (await this.repository.compareAndSwap(next, record.version ?? 0)) {
        this.tasks.kick();
        return result(next, false);
      }
    }
    throw new SubmissionRequestConflict();
  }

  count() { return this.repository.count(); }
  pendingCount() { return this.tasks.pendingCount(); }

  private async wait(id: string, signal?: AbortSignal): Promise<LogSubmissionResult | undefined> {
    // Preserve immediate confirmations while allowing slow work to use the existing polling API.
    const until = Date.now() + 1_000;
    while (Date.now() < until) {
      signal?.throwIfAborted();
      const record = await this.repository.read(id);
      if (!record) return undefined;
      if (!["queued", "analyzing", "creating_bug"].includes(record.status)) return result(record, false);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    return this.read(id);
  }

  private pendingAnalysis(record: LogSubmissionRecord, revision = 1, analysis?: LogAnalysisDraft): LogSubmissionRecord {
    const resolvedAnalysis = analysis ?? record.analysis;
    if (!resolvedAnalysis) throw new Error("analysis unavailable");
    return { ...record, status: "analyzed", decisionStatus: "awaiting_confirmation", analysisRevision: revision,
      analysisExpiresAt: new Date(Date.now() + ANALYSIS_TTL_MS).toISOString(), analysis: resolvedAnalysis, outcome: undefined,
      completedAt: new Date().toISOString(), error: undefined, failure: undefined };
  }

  async close(): Promise<void> {
    this.shutdown.abort();
    await this.tasks.close();
  }

  private notificationReason(record: LogSubmissionRecord): string {
    const rawApplication = record.prompt?.targetApplication ?? record.source.productName;
    const application = rawApplication?.replace(/[\r\n\u0000-\u001f]+/g, " ").trim();
    return application
      ? `指定应用${Array.from(application).slice(0, 100).join("")}在日志/截图/录屏中无法分析出有效缺陷，请补充说明`
      : "在日志/截图/录屏中无法分析出指定应用的有效缺陷，请补充说明";
  }

  private async notificationOutcome(record: LogSubmissionRecord, analysis: LogAnalysisDraft, token: string | undefined,
    signal: AbortSignal, context: SubmissionTaskContext): Promise<LogSubmissionOutcome> {
    const reason = this.notificationReason(record);
    let notification;
    if (this.notifier) {
      if (!token || !this.workflowClient || !this.userDirectory) throw new Error("Notification identity unavailable");
      const user = await this.workflowClient.resolveCurrentUser(token, signal);
      const userId = await this.userDirectory.resolveUserId(user.name, signal);
      await context.update({ notificationStartedAt: new Date().toISOString() });
      notification = await this.notifier.notify({ title: analysis.title, reason, userId }, signal);
    }
    return { action: "notify_dingtalk", reason, steps: analysis.steps, ...(notification ? { notification } : {}) };
  }

  private async createOutcome(context: SubmissionTaskContext, record: LogSubmissionRecord,
    analysis: LogAnalysisDraft, token: string): Promise<LogSubmissionOutcome> {
    if (!this.workflowClient) throw new Error("ZenTao submission workflow unavailable");
    const creationKey = record.creationKey ?? `${PLATFORM_SUBMISSION_PREFIX}${createHash("sha256").update(record.submissionId).digest("hex")}`;
    if (record.creationKey || context.attempt.operation === "reconcile") {
      const found = await this.workflowClient.findCreatedBug?.(record.source.productID!, creationKey, token, context.signal);
      if (!found) throw new Error("Creation outcome remains unknown");
      return { action: "create_bug", title: analysis.title, bugId: found.bugId,
        bugUrl: this.workflowClient.bugViewUrl(found.bugId), attachments: found.attachments,
        ...(found.richText ? { richText: found.richText } : {}) };
    }
    const analyzed: LogSubmissionRecord = { ...record, status: "analyzed", analysis, outcome: undefined, error: undefined };
    const request = parseZentaoBugCreateInput(await submissionBugRequest(analyzed, token, this.workflowClient));
    request.bug.steps = `<!-- ${PLATFORM_SUBMISSION_LABEL}: ${creationKey} -->${request.bug.steps ?? ""}`;
    const zentaoAttachments = record.attachments.filter(attachment => attachment.role !== "reference_image");
    await context.update({ status: "creating_bug", analysis, creationKey });
    let created;
    try { created = await this.workflowClient.createBugWithFiles(request.bug, zentaoAttachments, request.token, context.signal); }
    catch (error) {
      context.signal.throwIfAborted();
      created = await this.workflowClient.findCreatedBug?.(record.source.productID!, creationKey, token, context.signal);
      if (!created) throw error;
    }
    return { action: "create_bug", title: analysis.title, bugId: created.bugId,
      bugUrl: this.workflowClient.bugViewUrl(created.bugId), attachments: created.attachments,
      ...(created.richText ? { richText: created.richText } : {}) };
  }

  private async execute(context: SubmissionTaskContext): Promise<Partial<LogSubmissionRecord>> {
    const { record, payload, signal } = context;
    if (context.attempt.operation === "create_bug" || context.attempt.operation === "reconcile") {
      if (!record.analysis || !payload.token) throw new InvalidLogSubmission("token");
      const outcome = await this.createOutcome(context, record, record.analysis, payload.token);
      return { status: "analyzed", decisionStatus: "created", outcome, error: undefined, failure: undefined };
    }
    const source = analysisInput(record);
    const analysis = context.attempt.operation === "analyze" && record.analysis ? record.analysis : await this.analyzer.analyze(source.content, source.fileName,
      analysisContext(record, payload.remark, context.attempt.operation === "reanalyze" && record.analysis
        ? analysisSnapshot(record.analysis) : undefined), signal);
    await context.update({ analysis });
    if (record.echo !== false) {
      const pending = this.pendingAnalysis(record, context.attempt.operation === "reanalyze" ? (record.analysisRevision ?? 0) + 1 : 1, analysis);
      // Attempts are owned by the runner; an old analysis snapshot must not replace its lease/history.
      const { attempts: _attempts, version: _version, ...patch } = pending;
      return patch;
    }
    if (analysis.routing.action === "notify_dingtalk") {
      await context.update({ analysis, executionStage: "notification" });
      const outcome = await this.notificationOutcome(record, analysis, payload.token, signal, context);
      return { status: "analyzed", analysis, outcome };
    }
    if (!this.workflowClient) return { status: "analyzed", analysis };
    if (!payload.token) throw new InvalidLogSubmission("token");
    const outcome = await this.createOutcome(context, record, analysis, payload.token);
    return { status: "analyzed", analysis, outcome, decisionStatus: "created" };
  }
}
