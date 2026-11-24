import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { LogSubmissionRepository } from "./submission-repository.js";
import { classifySubmissionFailure, unknownOutcomeFailure } from "./submission-failure.js";
import type { LogSubmissionFailure, LogSubmissionRecord, SubmissionAttempt, SubmissionOperation } from "./types.js";

export interface SubmissionTaskOptions {
  key?: Buffer;
  queueTimeoutMs?: number;
  executionTimeoutMs?: number;
  leaseMs?: number;
  pollMs?: number;
  scanMs?: number;
  concurrency?: number;
  autoStart?: boolean;
  now?: () => number;
}

export interface SubmissionTaskPayload { token?: string; remark?: string; }
export interface SubmissionTaskContext {
  record: LogSubmissionRecord;
  attempt: SubmissionAttempt;
  payload: SubmissionTaskPayload;
  signal: AbortSignal;
  update(patch: Partial<LogSubmissionRecord>): Promise<void>;
}

export class SubmissionLeaseLost extends Error { constructor() { super("Submission attempt is no longer current"); } }
export class SubmissionRequestConflict extends Error { constructor() { super("requestId already exists with different input"); } }

export function currentAttempt(record: LogSubmissionRecord): SubmissionAttempt | undefined { return record.attempts?.at(-1); }

export function taskFailure(code: "QUEUE_TIMEOUT" | "EXECUTION_TIMEOUT" | "WORKER_LOST" | "CANCELLED"
  | "CREATION_OUTCOME_UNKNOWN", creation = false): LogSubmissionFailure {
  return { stage: creation ? "creation" : "analysis", code,
    message: { QUEUE_TIMEOUT: "排队超过截止时间，任务已终止", EXECUTION_TIMEOUT: "执行超过截止时间，任务已终止",
      WORKER_LOST: "工作进程失联，任务已终止", CANCELLED: "任务已取消",
      CREATION_OUTCOME_UNKNOWN: "禅道建单结果待核实；重试仅核实原建单，不会重复创建" }[code],
    retryable: code !== "CANCELLED" };
}

function interrupted<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    operation.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); });
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  });
}

/** PostgreSQL itself is the durable queue. There is no separate enqueue step to lose. */
export class SubmissionTasks {
  private readonly key: Buffer;
  private readonly owner = randomUUID();
  private readonly now: () => number;
  private readonly active = new Map<string, { abort: AbortController; promise: Promise<void> }>();
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private readonly shutdown = new AbortController();
  private pumping?: Promise<void>;
  private scanning?: Promise<void>;
  private started = false;
  readonly queueTimeoutMs: number;
  readonly executionTimeoutMs: number;
  private readonly leaseMs: number;
  private readonly concurrency: number;

  constructor(private readonly repository: LogSubmissionRepository,
    private readonly execute: (context: SubmissionTaskContext) => Promise<Partial<LogSubmissionRecord>>,
    private readonly options: SubmissionTaskOptions = {}) {
    this.key = options.key ?? randomBytes(32);
    this.now = options.now ?? Date.now;
    this.queueTimeoutMs = options.queueTimeoutMs ?? 180_000;
    this.executionTimeoutMs = options.executionTimeoutMs ?? 600_000;
    this.leaseMs = options.leaseMs ?? 90_000;
    this.concurrency = options.concurrency ?? 2;
    if (this.key.length !== 32) throw new Error("Submission encryption key must contain 32 bytes");
    if (options.autoStart !== false) this.start();
  }

  start(): void {
    if (this.timers.length || this.shutdown.signal.aborted) return;
    this.started = true;
    this.timers.push(setInterval(() => { void this.pump().catch(() => this.logError("poll")); }, this.options.pollMs ?? 1_000));
    this.timers.push(setInterval(() => { void this.sweep().catch(() => this.logError("sweep")); }, this.options.scanMs ?? 30_000));
    this.timers.forEach(timer => timer.unref());
    this.kick();
    void this.sweep().catch(() => this.logError("sweep"));
  }

  private logError(operation: string): void {
    console.error(JSON.stringify({ event: "zentao.submission.tasks.unavailable", operation }));
  }

  prepare(record: LogSubmissionRecord, operation: SubmissionOperation, payload: SubmissionTaskPayload,
    requestId?: string, requestHash?: string): LogSubmissionRecord {
    const attemptId = randomUUID(), iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(`${record.submissionId}:${attemptId}`));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
    const now = this.now();
    const attempt: SubmissionAttempt = { id: attemptId, number: (record.attempts?.length ?? 0) + 1, operation,
      status: "queued", queuedAt: new Date(now).toISOString(), queueDeadlineAt: new Date(now + this.queueTimeoutMs).toISOString(),
      payload: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64"),
      ...(requestId ? { requestId, requestHash } : {}) };
    return { ...record, status: "queued", startedAt: undefined, completedAt: undefined, error: undefined, failure: undefined,
      executionStage: operation === "create_bug" || operation === "reconcile" ? "creation" : "analysis",
      attempts: [...record.attempts ?? [], attempt] };
  }

  kick(): void {
    if (this.started) queueMicrotask(() => { void this.pump().catch(() => this.logError("poll")); });
  }

  pump(): Promise<void> {
    this.pumping ??= this.dispatch().finally(() => { this.pumping = undefined; });
    return this.pumping;
  }

  private async dispatch(): Promise<void> {
    if (this.shutdown.signal.aborted) return;
    let after = "";
    while (this.active.size < this.concurrency) {
      const records = await this.repository.pending(after);
      if (!records.length) return;
      for (const record of records) {
        after = record.submissionId;
        if (this.shutdown.signal.aborted || this.active.size >= this.concurrency) return;
        const attempt = currentAttempt(record);
        if (record.status !== "queued" || attempt?.status !== "queued") continue;
        if (Date.parse(attempt.queueDeadlineAt) <= this.now()) { await this.end(record, taskFailure("QUEUE_TIMEOUT")); continue; }
        const now = this.now();
        const claimed: SubmissionAttempt = { ...attempt, status: "running", owner: this.owner,
          startedAt: new Date(now).toISOString(), executionDeadlineAt: new Date(now + this.executionTimeoutMs).toISOString(),
          leaseUntil: new Date(now + this.leaseMs).toISOString() };
        const next = { ...record, status: attempt.operation === "create_bug" || attempt.operation === "reconcile"
          ? "creating_bug" as const : "analyzing" as const, startedAt: claimed.startedAt,
        attempts: [...record.attempts!.slice(0, -1), claimed] };
        if (!await this.repository.compareAndSwap(next, record.version ?? 0)) continue;
        const abort = new AbortController();
        const promise = this.run({ ...next, version: (record.version ?? 0) + 1 }, claimed, abort)
          .catch(() => this.logError("execute")).finally(() => { this.active.delete(attempt.id); this.kick(); });
        this.active.set(attempt.id, { abort, promise });
      }
      if (records.length < 100) return;
    }
  }

  private decrypt(record: LogSubmissionRecord, attempt: SubmissionAttempt): SubmissionTaskPayload {
    const bytes = Buffer.from(attempt.payload!, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${record.submissionId}:${attempt.id}`));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")) as SubmissionTaskPayload;
  }

  retryPayload(record: LogSubmissionRecord, token: string): SubmissionTaskPayload {
    const previous = currentAttempt(record);
    return { ...(previous?.payload ? this.decrypt(record, previous) : {}), token };
  }

  private async run(record: LogSubmissionRecord, attempt: SubmissionAttempt, abort: AbortController): Promise<void> {
    const signal = AbortSignal.any([abort.signal, this.shutdown.signal]);
    const timeout = setTimeout(() => abort.abort(new SubmissionLeaseLost()), Math.max(1, Date.parse(attempt.executionDeadlineAt!) - this.now()));
    const heartbeat = setInterval(() => {
      void this.owned(record.submissionId, attempt.id, current => current).catch(() => abort.abort(new SubmissionLeaseLost()));
    }, Math.max(10, Math.floor(this.leaseMs / 3)));
    timeout.unref(); heartbeat.unref();
    try {
      if (Date.parse(attempt.queueDeadlineAt) <= this.now()) {
        await this.end(record, taskFailure("QUEUE_TIMEOUT")); return;
      }
      await this.owned(record.submissionId, attempt.id, current => current);
      const payload = this.decrypt(record, attempt);
      const patch = await interrupted(this.execute({ record, attempt, payload, signal,
        update: async patch => { signal.throwIfAborted(); await this.owned(record.submissionId, attempt.id, current => ({ ...current, ...patch })); } }), signal);
      signal.throwIfAborted();
      await this.owned(record.submissionId, attempt.id, current => ({ ...current, ...patch,
        completedAt: new Date(this.now()).toISOString(), attempts: current.attempts!.map(item => item.id === attempt.id
          ? { ...item, status: "succeeded", completedAt: new Date(this.now()).toISOString(), payload: undefined,
            owner: undefined, leaseUntil: undefined } : item) }));
    } catch (error) {
      const current = await this.repository.read(record.submissionId);
      if (currentAttempt(current ?? record)?.id !== attempt.id || currentAttempt(current ?? record)?.owner !== this.owner) return;
      if (!current || currentAttempt(current)?.status !== "running") return;
      const creation = Boolean(current.creationKey);
      const failure = current.notificationStartedAt ? unknownOutcomeFailure("notification")
        : signal.aborted ? taskFailure(this.now() >= Date.parse(attempt.executionDeadlineAt!) ? "EXECUTION_TIMEOUT" : "WORKER_LOST", creation)
        : creation ? taskFailure("CREATION_OUTCOME_UNKNOWN", true)
          : classifySubmissionFailure(error, current.executionStage ?? (current.status === "creating_bug" ? "creation" : "analysis"));
      await this.end(current, failure);
    } finally { clearTimeout(timeout); clearInterval(heartbeat); }
  }

  private async owned(id: string, attemptId: string,
    change: (record: LogSubmissionRecord) => LogSubmissionRecord): Promise<void> {
    for (let retries = 0; retries < 12; retries++) {
      const current = await this.repository.read(id), attempt = current && currentAttempt(current);
      if (!current || attempt?.id !== attemptId || attempt.owner !== this.owner || attempt.status !== "running"
        || !["analyzing", "creating_bug"].includes(current.status) || Date.parse(attempt.executionDeadlineAt!) <= this.now()
        || Date.parse(attempt.leaseUntil!) <= this.now()) throw new SubmissionLeaseLost();
      const next = change(current);
      if (currentAttempt(next)?.status === "running") next.attempts = next.attempts!.map(item => item.id === attemptId
        ? { ...item, leaseUntil: new Date(this.now() + this.leaseMs).toISOString() } : item);
      if (await this.repository.compareAndSwap(next, current.version ?? 0)) return;
    }
    throw new SubmissionLeaseLost();
  }

  private async end(record: LogSubmissionRecord, failure: LogSubmissionFailure): Promise<boolean> {
    if (record.notificationStartedAt) failure = { ...failure, stage: "notification", retryable: false };
    if ((record.retryCount ?? 0) >= 3) failure = { ...failure, retryable: false };
    const attempt = currentAttempt(record), completedAt = new Date(this.now()).toISOString();
    const next: LogSubmissionRecord = { ...record, status: "failed", completedAt, error: failure.message, failure,
      attempts: record.attempts?.map(item => item.id === attempt?.id ? { ...item, status: "failed", completedAt,
        failure, owner: undefined, leaseUntil: undefined } : item) };
    const saved = await this.repository.compareAndSwap(next, record.version ?? 0);
    if (saved && attempt) this.active.get(attempt.id)?.abort.abort(new SubmissionLeaseLost());
    return saved;
  }

  sweep(): Promise<void> {
    this.scanning ??= this.inspect().finally(() => { this.scanning = undefined; });
    return this.scanning;
  }

  private async inspect(): Promise<void> {
    let after = "";
    while (!this.shutdown.signal.aborted) {
      const records = await this.repository.pending(after);
      if (!records.length) return;
      for (const record of records) {
        after = record.submissionId;
        const attempt = currentAttempt(record);
        if (!attempt) {
          const failure = taskFailure(record.status === "creating_bug" ? "CREATION_OUTCOME_UNKNOWN" : "WORKER_LOST", record.status === "creating_bug");
          await this.end(record, record.status === "creating_bug" ? { ...failure, retryable: false } : failure);
          continue;
        }
        const now = this.now();
        if (attempt.status === "queued" && Date.parse(attempt.queueDeadlineAt) <= now) await this.end(record, taskFailure("QUEUE_TIMEOUT"));
        if (attempt.status === "running") {
          const code = Date.parse(attempt.executionDeadlineAt!) <= now ? "EXECUTION_TIMEOUT"
            : Date.parse(attempt.leaseUntil!) <= now ? "WORKER_LOST" : undefined;
          if (code) await this.end(record, taskFailure(code, Boolean(record.creationKey)));
        }
      }
      if (records.length < 100) return;
    }
  }

  async cancel(id: string): Promise<void> {
    for (let retries = 0; retries < 12; retries++) {
      const record = await this.repository.read(id);
      if (!record || !["queued", "analyzing", "creating_bug"].includes(record.status)) return;
      if (await this.end(record, taskFailure(record.creationKey ? "CREATION_OUTCOME_UNKNOWN" : "CANCELLED", Boolean(record.creationKey)))) return;
    }
    throw new SubmissionLeaseLost();
  }

  pendingCount(): number { return this.active.size; }
  async close(): Promise<void> {
    this.timers.forEach(clearInterval);
    this.shutdown.abort(new SubmissionLeaseLost());
    await Promise.allSettled([...this.active.values()].map(task => task.promise));
    await Promise.allSettled([this.pumping, this.scanning]);
  }
}
