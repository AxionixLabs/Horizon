import type { Channel, DeliveryJob, DeliveryRecord, JobQueue, Repository, Webhook } from "../src/domain.js";

export class MemoryRepository implements Repository {
  webhooks = new Map<string, Webhook>();
  channels = new Map<string, Channel>();
  deliveries: DeliveryRecord[] = [];
  async initialize() {}
  async close() {}
  async getWebhookByKey(key: string) { return [...this.webhooks.values()].find((item) => item.key === key && item.enabled) ?? null; }
  async getChannel(id: string) { const item = this.channels.get(id); return item?.enabled ? item : null; }
  async saveWebhook(webhook: Webhook) { this.webhooks.set(webhook.id, webhook); }
  async saveChannel(channel: Channel) { this.channels.set(channel.id, channel); }
  async appendDelivery(record: DeliveryRecord) { this.deliveries.push(record); }
  async listDeliveries(notificationId: string) { return this.deliveries.filter((item) => item.notificationId === notificationId); }
}

export class MemoryQueue implements JobQueue {
  jobs: DeliveryJob[] = [];
  retries: Array<{ job: DeliveryJob; delay: number }> = [];
  dedup = new Set<string>();
  acked: DeliveryJob[] = [];
  async connect() {}
  async close() {}
  async enqueue(job: DeliveryJob) { this.jobs.push(job); }
  async reserve() { return this.jobs.shift() ?? null; }
  async ack(job: DeliveryJob) { this.acked.push(job); }
  async retry(job: DeliveryJob, delay: number) { this.retries.push({ job: { ...job, attempt: job.attempt + 1 }, delay }); }
  async recover() {}
  async isDuplicate(key: string) { if (this.dedup.has(key)) return true; this.dedup.add(key); return false; }
}
