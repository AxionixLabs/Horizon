import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { JobType, JobsOptions } from "bullmq";
import type { NotificationQueueConfig } from "../../src/config.js";
import type { DomainEvent } from "../../src/events/types.js";
import { BullMqNotificationQueue, type BullMqJobClient, type BullMqQueueClient } from "../../src/notifications/bullmq-queue.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";
import type { NotificationTask } from "../../src/notifications/types.js";
import { processNotificationTask } from "../../src/notifications/worker.js";

const config: NotificationQueueConfig = {
  driver: "redis",
  name: "test-notifications",
  redisUrl: "redis://redis:6379",
  attempts: 4,
  backoffMs: 250,
  workerConcurrency: 2,
};

function task(overrides: Partial<NotificationTask> = {}): NotificationTask {
  const event: DomainEvent = {
    id: "event-1",
    type: "push",
    source: "gitlab",
    occurredAt: "2026-01-01T00:00:00Z",
    repository: "relayhub",
    branch: "main",
    dedupKey: "gitlab:push:relayhub:abcdef12",
    payload: {},
  };
  return {
    id: "task-1",
    ruleId: "push-rule",
    channel: "dingtalk",
    message: { title: "Push", markdown: "push", text: "push" },
    event,
    dedupKey: "push-rule:dingtalk:gitlab:push:relayhub:abcdef12",
    dedupWindowMs: 60_000,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

class FakeQueue implements BullMqQueueClient {
  jobs: Array<{ name: string; data: NotificationTask; opts?: JobsOptions }> = [];
  closed = false;
  job?: BullMqJobClient;

  async addBulk(jobs: Array<{ name: string; data: NotificationTask; opts?: JobsOptions }>) {
    this.jobs.push(...jobs);
    return jobs.map((job) => ({ id: job.opts?.jobId }));
  }

  async getJobCounts(..._types: JobType[]) {
    return { waiting: 2, active: 1, delayed: 3, completed: 5, failed: 4 };
  }

  async getWorkersCount() { return 1; }
  async isPaused() { return false; }
  async waitUntilReady() {}
  async getJob() { return this.job; }
  async close() { this.closed = true; }
}

describe("BullMQ notification queue", () => {
  it("enqueues serializable tasks with retries, retention, and hashed deduplication", async () => {
    const client = new FakeQueue();
    const queue = new BullMqNotificationQueue(config, client);

    const result = await queue.enqueue([task()]);

    assert.equal(result[0]?.status, "queued");
    assert.equal(result[0]?.jobId, "task-1");
    assert.equal(client.jobs[0]?.opts?.attempts, 4);
    assert.deepEqual(client.jobs[0]?.opts?.backoff, { type: "exponential", delay: 250 });
    const deduplication = client.jobs[0]?.opts?.deduplication;
    assert.equal(deduplication?.ttl, 60_000);
    assert.match(deduplication?.id ?? "", /^[a-f0-9]{64}$/);
    assert.doesNotMatch(deduplication?.id ?? "", /relayhub/);
  });

  it("reports queue state and closes its Redis client", async () => {
    const client = new FakeQueue();
    const queue = new BullMqNotificationQueue(config, client);

    assert.deepEqual(await queue.status(), {
      driver: "redis",
      name: "test-notifications",
      ready: true,
      paused: false,
      workers: 1,
      counts: { waiting: 2, active: 1, delayed: 3, completed: 5, failed: 4 },
    });
    await queue.close();
    assert.equal(client.closed, true);
  });

  it("avoids Redis writes for empty batches and allows tasks without deduplication", async () => {
    const client = new FakeQueue();
    const queue = new BullMqNotificationQueue(config, client);

    assert.deepEqual(await queue.enqueue([]), []);
    await queue.enqueue([task({ dedupWindowMs: 0 })]);

    assert.equal(client.jobs.length, 1);
    assert.equal(client.jobs[0]?.opts?.deduplication, undefined);
  });

  it("records a BullMQ deduplication hit as skipped", async () => {
    const client = new FakeQueue();
    client.addBulk = async () => [{ id: "existing-task" }];
    const queue = new BullMqNotificationQueue(config, client);

    const result = await queue.enqueue([task()]);

    assert.equal(result[0]?.status, "skipped");
    assert.equal(result[0]?.reason, "duplicate event");
    assert.equal(result[0]?.jobId, "existing-task");
  });

  it("retries failed jobs and removes cancellable jobs", async () => {
    const client = new FakeQueue();
    let state = "failed";
    let removed = false;
    let resetAttempts = false;
    client.job = {
      async getState() { return state; },
      async retry(_state, options) { state = "waiting"; resetAttempts = options?.resetAttemptsMade === true
        && options.resetAttemptsStarted === true; },
      async remove() { removed = true; },
    };
    const queue = new BullMqNotificationQueue(config, client);

    await queue.retry("task-1");
    await queue.cancel("task-1");

    assert.equal(state, "waiting");
    assert.equal(resetAttempts, true);
    assert.equal(removed, true);
  });

  it("rejects missing or active jobs during manual operations", async () => {
    const client = new FakeQueue();
    const queue = new BullMqNotificationQueue(config, client);
    await assert.rejects(queue.retry("missing"), /was not found/);
    client.job = { async getState() { return "active"; }, async retry() {}, async remove() {} };
    await assert.rejects(queue.cancel("task-1"), /active and cannot be cancelled/);
  });

  it("turns delivery failures into worker errors so BullMQ retries them", async () => {
    const center = new NotificationCenter([{
      name: "dingtalk",
      async send() { throw new Error("temporary outage"); },
    }]);

    await assert.rejects(processNotificationTask(center, task()), /temporary outage/);
  });

  it("returns successful worker deliveries", async () => {
    const center = new NotificationCenter([{
      name: "dingtalk",
      async send() { return { channel: "dingtalk", status: "sent", sentAt: "2026-01-01T00:00:01Z" }; },
    }]);

    assert.deepEqual(await processNotificationTask(center, task()), {
      channel: "dingtalk",
      status: "sent",
      sentAt: "2026-01-01T00:00:01Z",
    });
  });
});
