import { createClient, type RedisClientType } from "redis";
import type { DeliveryJob, JobQueue } from "./domain.js";

const READY = "notification:queue:ready";
const PROCESSING = "notification:queue:processing";
const DELAYED = "notification:queue:delayed";

export class RedisJobQueue implements JobQueue {
  private readonly client: RedisClientType;

  constructor(url: string) { this.client = createClient({ url }); }

  async connect(): Promise<void> {
    this.client.on("error", (error) => console.error("redis error", error));
    await this.client.connect();
  }

  async close(): Promise<void> { if (this.client.isOpen) await this.client.quit(); }
  async enqueue(job: DeliveryJob): Promise<void> { await this.client.lPush(READY, JSON.stringify(job)); }

  async reserve(timeoutSeconds: number): Promise<DeliveryJob | null> {
    const deadline = Date.now() + timeoutSeconds * 1_000;
    do {
      await this.promoteDelayed();
      const raw = await this.client.rPopLPush(READY, PROCESSING);
      if (raw) return JSON.parse(raw) as DeliveryJob;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    return null;
  }

  async ack(job: DeliveryJob): Promise<void> {
    await this.client.lRem(PROCESSING, 1, JSON.stringify(job));
  }

  async retry(job: DeliveryJob, delayMs: number): Promise<void> {
    const serialized = JSON.stringify(job);
    const next = JSON.stringify({ ...job, attempt: job.attempt + 1 });
    const transaction = this.client.multi();
    transaction.lRem(PROCESSING, 1, serialized);
    transaction.zAdd(DELAYED, { score: Date.now() + delayMs, value: next });
    await transaction.exec();
  }

  async recover(): Promise<void> {
    while (true) {
      const raw = await this.client.rPopLPush(PROCESSING, READY);
      if (!raw) break;
    }
    await this.promoteDelayed();
  }

  async isDuplicate(key: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.client.set(`notification:dedup:${key}`, "1", { NX: true, EX: ttlSeconds });
    return result === null;
  }

  private async promoteDelayed(): Promise<void> {
    await this.client.eval(`
      local jobs = redis.call('ZRANGEBYSCORE', KEYS[1], 0, ARGV[1], 'LIMIT', 0, 100)
      for _, job in ipairs(jobs) do
        if redis.call('ZREM', KEYS[1], job) == 1 then
          redis.call('LPUSH', KEYS[2], job)
        end
      end
      return #jobs
    `, { keys: [DELAYED, READY], arguments: [Date.now().toString()] });
  }
}
