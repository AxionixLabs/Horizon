import { createHash, randomUUID } from "node:crypto";
import { DeterministicLogAnalyzer, sanitizeLogContent, type LogAnalyzer } from "./log-analysis.js";
import { parseLogSubmission } from "./submission-payload.js";
import type { LogSubmissionRecord, LogSubmissionResult, ZentaoBugAttachment, ZentaoBugSourceContext } from "./types.js";
import { InMemoryLogSubmissionRepository, type LogSubmissionRepository } from "./submission-repository.js";

export class LogSubmissionConflict extends Error {
  constructor(readonly submissionId: string) {
    super(`Log submission '${submissionId}' already exists with different input`);
  }
}

function sourceFrom(parsed: ReturnType<typeof parseLogSubmission>): ZentaoBugSourceContext {
  return {
    productID: parsed.productID,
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
    ...(record.prompt ? { prompt: { defectOccurredAt: record.prompt.defectOccurredAt,
      packageName: record.prompt.packageName, openedBuild: record.prompt.openedBuild, sha256: record.prompt.sha256 } } : {}),
    attachments: record.attachments.map(({ contentBase64: _contentBase64, ...attachment }) => attachment),
    receivedAt: record.receivedAt,
    ...(record.startedAt ? { startedAt: record.startedAt } : {}),
    ...(record.completedAt ? { completedAt: record.completedAt } : {}),
    ...(record.analysis ? { analysis: record.analysis } : {}),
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

function submissionHash(attachments: LogSubmissionRecord["attachments"], prompt?: LogSubmissionRecord["prompt"]): string {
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
  return record.sha256 === sha256 && JSON.stringify(record.source) === JSON.stringify(source);
}

export class ZentaoBugSubmissionService {
  private readonly shutdown = new AbortController();
  private readonly tasks = new Map<string, Promise<void>>();

  constructor(private readonly repository: LogSubmissionRepository = new InMemoryLogSubmissionRepository(),
    private readonly analyzer: LogAnalyzer = new DeterministicLogAnalyzer()) {}

  async submit(input: unknown, signal?: AbortSignal): Promise<LogSubmissionResult> {
    signal?.throwIfAborted();
    if (this.shutdown.signal.aborted) throw this.shutdown.signal.reason;
    const parsed = parseLogSubmission(input);
    const submissionId = parsed.submissionId ?? randomUUID();
    const attachments = storedAttachments(parsed.attachments);
    const sha256 = submissionHash(attachments, parsed.prompt);
    const source = sourceFrom(parsed);
    const existing = await this.repository.read(submissionId);
    if (existing) {
      const normalized = normalize(existing);
      if (!sameInput(normalized, sha256, source)) throw new LogSubmissionConflict(submissionId);
      this.resumeIfPending(normalized);
      return result(normalized, true);
    }
    const record: LogSubmissionRecord = {
      submissionId,
      receivedAt: new Date().toISOString(),
      sha256,
      source,
      ...(parsed.prompt ? { prompt: parsed.prompt } : {}),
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
    this.schedule(record);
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
    const updated: LogSubmissionRecord = { ...record, status: "analyzed", analysis,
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

  private resumeIfPending(record: LogSubmissionRecord): void {
    if (record.status === "queued" || record.status === "analyzing") this.schedule({ ...record, status: "queued",
      startedAt: undefined, completedAt: undefined, error: undefined });
  }

  private schedule(record: LogSubmissionRecord): void {
    if (this.tasks.has(record.submissionId) || this.shutdown.signal.aborted) return;
    const operation = this.run(record).catch(() => undefined).finally(() => { this.tasks.delete(record.submissionId); });
    this.tasks.set(record.submissionId, operation);
  }

  private async run(record: LogSubmissionRecord): Promise<void> {
    const analyzing: LogSubmissionRecord = { ...record, status: "analyzing", startedAt: new Date().toISOString(),
      completedAt: undefined, analysis: undefined, error: undefined };
    await this.repository.replace(analyzing);
    try {
      const analysisSource = analysisInput(analyzing);
      const analysis = await this.analyzer.analyze(analysisSource.content, analysisSource.fileName, analysisContext(analyzing),
        this.shutdown.signal);
      await this.repository.replace({ ...analyzing, status: "analyzed", analysis,
        completedAt: new Date().toISOString() });
    } catch {
      if (this.shutdown.signal.aborted) {
        await this.repository.replace({ ...analyzing, status: "queued", startedAt: undefined });
        return;
      }
      await this.repository.replace({ ...analyzing, status: "failed", error: "AI log analysis unavailable",
        completedAt: new Date().toISOString() });
    }
  }
}
