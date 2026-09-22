import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { createEventHistoryModule } from "../../src/events/module.js";
import { InMemoryEventRepository } from "../../src/events/repository.js";
import type { DomainEvent } from "../../src/events/types.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";
import type { NotificationQueue } from "../../src/notifications/queue.js";
import { NotificationService } from "../../src/notifications/queue.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import type { NotificationQueueResult, NotificationTask } from "../../src/notifications/types.js";
import { processNotificationTask } from "../../src/notifications/worker.js";

function event(id = "event-1"): DomainEvent {
  return {
    id,
    type: "push",
    source: "gitlab",
    occurredAt: "2026-01-01T00:00:00Z",
    repository: "relayhub",
    branch: "main",
    commit: "abcdef12",
    dedupKey: "gitlab:push:relayhub:abcdef12",
    payload: {},
  };
}

function task(): NotificationTask {
  return {
    id: "task-1",
    ruleId: "push-rule",
    channel: "dingtalk",
    message: { title: "Push", markdown: "push" },
    event: event(),
    dedupKey: "push-rule:dingtalk:gitlab:push:relayhub:abcdef12",
    dedupWindowMs: 60_000,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

class AdminQueue implements NotificationQueue {
  retried: string[] = [];
  cancelled: string[] = [];

  async enqueue(tasks: NotificationTask[]): Promise<NotificationQueueResult[]> {
    return tasks.map((item) => ({ taskId: item.id, channel: item.channel, status: "queued",
      recordedAt: "2026-01-01T00:00:01Z", jobId: item.id }));
  }

  async status() {
    return { driver: "redis" as const, name: "test", ready: true, paused: false, workers: 1,
      counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 1 } };
  }

  async retry(jobId: string) { this.retried.push(jobId); }
  async cancel(jobId: string) { this.cancelled.push(jobId); }
  async close() {}
}

describe("persistent event and notification lifecycle", () => {
  it("persists and queries deduplicated domain events through the audit capability", async () => {
    const application = createRelayApplication([createEventHistoryModule(new InMemoryEventRepository())]);
    await application.events.publish(event());
    await application.events.publish(event("duplicate-id"));

    const results = await application.capabilities.invoke("audit.events.query", {
      type: "push", source: "gitlab", repository: "relayhub",
    }) as DomainEvent[];

    assert.equal(results.length, 1);
    assert.equal(results[0]?.id, "event-1");
    await application.dispose();
  });

  it("tracks final worker failures, retries them, and cancels them", async () => {
    const repository = new InMemoryNotificationTaskRepository();
    const queue = new AdminQueue();
    const service = new NotificationService(new NotificationRuleEngine([]), queue, repository);
    const notificationTask = task();
    await repository.saveTasks([notificationTask]);
    await repository.recordQueueResults(await queue.enqueue([notificationTask]));

    const failed = { channel: "dingtalk", status: "failed" as const,
      sentAt: "2026-01-01T00:00:02Z", error: "DingTalk unavailable" };
    await repository.recordDelivery(notificationTask.id, failed, 5, true);
    assert.equal((await service.failures())[0]?.status, "failed");

    await service.retry(notificationTask.id);
    assert.deepEqual(queue.retried, ["task-1"]);
    assert.equal((await service.task(notificationTask.id))?.status, "queued");

    await repository.recordDelivery(notificationTask.id, failed, 5, true);
    await service.cancel(notificationTask.id);
    assert.deepEqual(queue.cancelled, ["task-1"]);
    assert.equal((await service.task(notificationTask.id))?.status, "cancelled");
    assert.deepEqual(await service.metrics(), {
      total: 1, queued: 0, processing: 0, sent: 0, failed: 0, cancelled: 1, pending: 0, skipped: 0, expired: 0, duplicates: 0,
    });
  });

  it("records intermediate and final delivery attempts from the worker", async () => {
    const repository = new InMemoryNotificationTaskRepository();
    const notificationTask = task();
    await repository.saveTasks([notificationTask]);
    const center = new NotificationCenter([{
      name: "dingtalk",
      async send() { throw new Error("temporary outage"); },
    }]);

    await assert.rejects(processNotificationTask(center, notificationTask, repository, 1, 2), /temporary outage/);
    assert.equal((await repository.findById(notificationTask.id))?.status, "retrying");
    await assert.rejects(processNotificationTask(center, notificationTask, repository, 2, 2), /temporary outage/);
    const record = await repository.findById(notificationTask.id);
    assert.equal(record?.status, "failed");
    assert.equal(record?.attemptsMade, 2);
    assert.equal(record?.deliveries?.length, 2);
  });
});
