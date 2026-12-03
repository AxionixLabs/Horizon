import { createHash } from "node:crypto";
import { Queue, type JobType, type JobsOptions } from "bullmq";
import type { NotificationQueueConfig } from "../config.js";
import type { DeliveryResult, NotificationQueueResult, NotificationQueueStatus, NotificationTask } from "./types.js";
import type { NotificationJobState, NotificationQueue } from "./queue.js";
import { PLATFORM_NAMESPACE } from "../branding.js";

interface QueueJobInput {
  name: string;
  data: NotificationTask;
  opts?: JobsOptions;
}

export interface BullMqQueueClient {
  addBulk(jobs: QueueJobInput[]): Promise<Array<{ id?: string }>>;
  getJobCounts(...types: JobType[]): Promise<Record<string, number>>;
  getWorkersCount(): Promise<number>;
  isPaused(): Promise<boolean>;
  waitUntilReady(): Promise<unknown>;
  close(): Promise<void>;
  getJob?(jobId: string): Promise<BullMqJobClient | undefined>;
  on?(event: "error", listener: (error: Error) => void): unknown;
}

export interface BullMqJobClient {
  data?: { deliveryReceipt?: unknown };
  returnvalue?: unknown;
  attemptsMade?: number;
  failedReason?: string;
  getState(): Promise<string>;
  retry(state?: "completed" | "failed", options?: { resetAttemptsMade?: boolean; resetAttemptsStarted?: boolean }): Promise<void>;
  remove(options?: { removeChildren?: boolean }): Promise<void>;
}

const STATUS_TIMEOUT_MS = 3_000;
const ENQUEUE_TIMEOUT_MS = 5_000;

async function within<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`notification queue status timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function deduplicationId(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function jobOptions(task: NotificationTask, config: NotificationQueueConfig): JobsOptions {
  return {
    jobId: task.id,
    attempts: config.attempts,
    backoff: { type: "exponential", delay: config.backoffMs },
    deduplication: task.dedupWindowMs > 0
      ? { id: deduplicationId(task.dedupKey), ttl: task.dedupWindowMs }
      : undefined,
    removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
    stackTraceLimit: 10,
  };
}

export class BullMqNotificationQueue implements NotificationQueue {
  private readonly queue: BullMqQueueClient;

  constructor(private readonly config: NotificationQueueConfig, queue?: BullMqQueueClient) {
    this.queue = queue ?? new Queue<NotificationTask, DeliveryResult>(config.name, {
      connection: {
        url: config.redisUrl,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
      },
      prefix: PLATFORM_NAMESPACE,
    });
    this.queue.on?.("error", (error) => {
      console.error(JSON.stringify({ event: "notification.queue.error", error: error.message }));
    });
  }

  async enqueue(tasks: NotificationTask[]): Promise<NotificationQueueResult[]> {
    if (tasks.length === 0) return [];
    const jobs = await within(this.queue.addBulk(tasks.map((task) => ({
      name: task.channel,
      data: task,
      opts: jobOptions(task, this.config),
    }))), ENQUEUE_TIMEOUT_MS);
    const recordedAt = new Date().toISOString();
    return tasks.map((task, index) => {
      const jobId = jobs[index]?.id ?? task.id;
      const duplicate = jobId !== task.id;
      return {
        taskId: task.id,
        channel: task.channel,
        status: duplicate ? "skipped" : "queued",
        recordedAt,
        jobId,
        reason: duplicate ? "duplicate event" : undefined,
      };
    });
  }

  async status(): Promise<NotificationQueueStatus> {
    await within(this.queue.waitUntilReady(), STATUS_TIMEOUT_MS);
    const [counts, paused, workers] = await within(Promise.all([
      this.queue.getJobCounts("waiting", "active", "delayed", "completed", "failed"),
      this.queue.isPaused(),
      this.queue.getWorkersCount(),
    ]), STATUS_TIMEOUT_MS);
    return {
      driver: "redis",
      name: this.config.name,
      ready: true,
      paused,
      workers,
      counts: {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
      },
    };
  }

  async retry(jobId: string): Promise<void> {
    const job = await this.queue.getJob?.(jobId);
    if (!job) throw new Error(`notification queue job '${jobId}' was not found`);
    const state = await job.getState();
    if (state !== "failed") throw new Error(`notification queue job '${jobId}' is '${state}' and cannot be retried`);
    await job.retry("failed", { resetAttemptsMade: true, resetAttemptsStarted: true });
  }

  async inspect(jobId: string): Promise<NotificationJobState | undefined> {
    const job = await this.queue.getJob?.(jobId);
    if (!job) return undefined;
    const value = job.returnvalue ?? job.data?.deliveryReceipt;
    const result = value && typeof value === "object" && "status" in value
      && ["sent", "skipped", "failed"].includes(String(value.status))
      && "channel" in value && typeof value.channel === "string"
      && "sentAt" in value && typeof value.sentAt === "string" ? value as DeliveryResult : undefined;
    return { state: await job.getState(), result, attemptsMade: job.attemptsMade ?? 0, error: job.failedReason };
  }

  async cancel(jobId: string): Promise<void> {
    const job = await this.queue.getJob?.(jobId);
    if (!job) throw new Error(`notification queue job '${jobId}' was not found`);
    const state = await job.getState();
    if (state === "active") throw new Error(`notification queue job '${jobId}' is active and cannot be cancelled`);
    await job.remove({ removeChildren: true });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
