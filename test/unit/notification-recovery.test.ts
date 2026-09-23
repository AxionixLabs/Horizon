import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { NotificationService, type NotificationJobState, type NotificationQueue } from "../../src/notifications/queue.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";
import { NotificationRecovery } from "../../src/notifications/recovery.js";
import { processNotificationTask } from "../../src/notifications/worker.js";
import type { NotificationTask } from "../../src/notifications/types.js";
import { notificationTask } from "../helpers/notification-fixture.js";

class RecoveryQueue implements NotificationQueue {
  jobs = new Map<string, NotificationJobState>();
  enqueued: NotificationTask[] = [];
  fail = false;
  async enqueue(tasks: NotificationTask[]) {
    if (this.fail) throw new Error("Redis unavailable");
    this.enqueued.push(...structuredClone(tasks));
    return tasks.map(task => {
      this.jobs.set(task.id, { state: "waiting", attemptsMade: 0 });
      return { taskId: task.id, channel: task.channel, jobId: task.id, status: "queued" as const, recordedAt: new Date().toISOString() };
    });
  }
  async inspect(id: string) { return this.jobs.get(id); }
  async status() { return { driver: "redis" as const, name: "test", ready: true, paused: false, workers: 1,
    counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 } }; }
  async retry(id: string) { this.jobs.set(id, { state: "waiting", attemptsMade: 0 }); }
  async cancel(id: string) { this.jobs.delete(id); }
  async close() {}
}

const later = () => new Date(Date.now() + 1000).toISOString();
function fixture() {
  const repository = new InMemoryNotificationTaskRepository(), queue = new RecoveryQueue();
  const engine = new NotificationRuleEngine([{ id: "test-rule", name: "Test", channels: ["test"],
    render: () => ({ title: "New render", markdown: "This must not replace the frozen content" }) }]);
  return { repository, queue, service: new NotificationService(engine, queue, repository) };
}

describe("durable notification recovery", () => {
  it("protects running and final tasks from late enqueue acknowledgements, errors and stale worker jobs", async () => {
    const { repository, queue } = fixture();
    const task = notificationTask();
    await repository.saveTasks([task]);
    await repository.markProcessing(task.id, 1);
    await repository.recordQueueResults(await queue.enqueue([task]));
    assert.equal((await repository.findById(task.id))?.status, "processing");
    await repository.recordDelivery(task.id, { channel: "test", status: "sent", sentAt: later() }, 1, false);
    await repository.markEnqueueFailed([task.id], "late failure");
    await repository.recordDelivery(task.id, { channel: "test", status: "failed", sentAt: later() }, 2, true);
    const center = new NotificationCenter([{ name: "test", async send() { assert.fail("must not resend a completed task"); } }]);
    assert.equal((await processNotificationTask(center, task, repository)).status, "sent");
    const record = await repository.findById(task.id);
    assert.equal(record?.status, "sent");
    assert.equal(record.deliveries?.length, 1);
    assert.equal(await repository.prepareRetry(task.id), false);
    await assert.rejects(processNotificationTask(center, notificationTask("missing"), repository), /missing from durable/);
  });

  it("recovers a save-before-enqueue crash, reuses legacy IDs and frozen messages, and does not duplicate accepted jobs", async () => {
    const { repository, queue, service } = fixture();
    const legacy = notificationTask("legacy-uuid");
    await repository.saveTasks([legacy]);
    assert.deepEqual(await service.recover(later()), { checked: 1, errors: 0 });
    assert.equal(queue.enqueued.length, 1);
    assert.deepEqual(queue.enqueued[0], legacy);
    await service.handle(legacy.event);
    await service.recover(later());
    assert.equal(queue.enqueued.length, 1);
    assert.equal((await repository.query({})).length, 1);
    queue.jobs.clear();
    await service.recover(later());
    assert.equal(queue.enqueued.length, 2);
    assert.equal(queue.enqueued[1]?.id, legacy.id);
  });

  it("restores completed queue receipts without sending and exposes exhausted jobs for manual retry", async () => {
    const { repository, queue, service } = fixture();
    const done = notificationTask("done"), failed = notificationTask("failed");
    await repository.saveTasks([done, failed]);
    queue.jobs.set(done.id, { state: "completed", attemptsMade: 1,
      result: { channel: "test", status: "sent", sentAt: later() } });
    queue.jobs.set(failed.id, { state: "failed", attemptsMade: 5, error: "delivery exhausted" });
    await service.recover(later());
    assert.equal(queue.enqueued.length, 0);
    assert.equal((await repository.findById(done.id))?.status, "sent");
    assert.equal((await service.failures())[0]?.task.id, failed.id);
    await service.retry(failed.id);
    assert.equal((await service.task(failed.id))?.status, "queued");
    assert.equal(queue.jobs.get(failed.id)?.state, "waiting");
  });

  it("keeps enqueue failures visible, recovers after Redis returns and counts skipped reasons separately", async () => {
    const { repository, queue, service } = fixture();
    const task = notificationTask();
    await repository.saveTasks([task]);
    queue.fail = true;
    assert.equal((await service.recover(later())).errors, 1);
    assert.equal((await service.failures())[0]?.status, "enqueue_failed");
    await assert.rejects(service.retry(task.id), /Redis unavailable/);
    queue.fail = false;
    await service.retryFailures();
    assert.equal((await service.task(task.id))?.status, "queued");
    for (const [id, reason] of [["expired", "notification expired"], ["duplicate", "duplicate event"]]) {
      const skipped = notificationTask(id);
      await repository.saveTasks([skipped]);
      await repository.recordDelivery(skipped.id, { channel: "test", status: "skipped", sentAt: later(), reason }, 1, false);
    }
    const metrics = await service.metrics();
    assert.equal(metrics.sent, 0); assert.equal(metrics.skipped, 2);
    assert.equal(metrics.expired, 1); assert.equal(metrics.duplicates, 1);
  });

  it("does not invent success for completed jobs without receipts or recreate cancelled tasks", async () => {
    const { repository, queue, service } = fixture();
    const task = notificationTask();
    await repository.saveTasks([task]);
    queue.jobs.set(task.id, { state: "completed", attemptsMade: 1 });
    assert.equal((await service.recover(later())).errors, 1);
    assert.equal((await service.metrics()).sent, 0);
    await service.cancel(task.id);
    await service.recover(later());
    assert.equal((await service.task(task.id))?.status, "cancelled");
    assert.equal(queue.enqueued.length, 0);
  });

  it("uses stable identities for every event type and keeps channels distinct", () => {
    const engine = new NotificationRuleEngine([{ id: "all", name: "all", channels: ["app", "web"],
      render: () => ({ title: "title", markdown: "body" }) }]);
    for (const type of ["push", "pipeline", "release", "publication_review", "qa_digest", "qa_web_digest", "web_tasks"] as const) {
      const event = { ...notificationTask().event, type };
      const first = engine.evaluate(event);
      assert.deepEqual(first.map(task => task.id), engine.evaluate(event).map(task => task.id));
      assert.notEqual(first[0]?.id, first[1]?.id);
    }
  });

  it("runs recovery in the background, prevents overlap and waits for cleanup", async t => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { service } = fixture();
    let finish!: () => void, calls = 0;
    t.mock.method(service, "recover", async () => { calls++; await new Promise<void>(resolve => { finish = resolve; }); return { checked: 2, errors: 1 }; });
    const recovery = new NotificationRecovery(service, 30_000);
    recovery.start(); recovery.start();
    t.mock.timers.tick(60_000);
    assert.equal(calls, 1);
    const closing = recovery.close(); finish(); await closing;
    assert.equal(recovery.status().running, false);
    assert.equal(recovery.status().checked, 2);
    assert.match(recovery.status().lastError!, /could not be recovered/);
    recovery.start(); assert.equal(calls, 1);
    t.mock.method(service, "recover", async () => { throw Error("secret database error"); });
    const unavailable = new NotificationRecovery(service); unavailable.start(); await setImmediate();
    assert.equal(unavailable.status().lastError, "Notification recovery temporarily unavailable");
    await unavailable.close();
  });

  it("retains successful receipts across database write failures and falls back to the database if receipt caching fails", async t => {
    const { repository } = fixture();
    const task = notificationTask(); await repository.saveTasks([task]);
    let sends = 0;
    const center = new NotificationCenter([{ name: "test", async send() {
      sends++; return { channel: "test", status: "sent", sentAt: later() };
    } }]);
    const failedWrite = t.mock.method(repository, "recordDelivery", async () => { throw new Error("write failure"); });
    await assert.rejects(processNotificationTask(center, task, repository, 1, 2,
      async result => { task.deliveryReceipt = result; }), /write failure/);
    failedWrite.mock.restore();
    assert.equal((await processNotificationTask(center, task, repository, 2, 2)).status, "sent");
    assert.equal(sends, 1);
    const uncached = notificationTask("uncached"); await repository.saveTasks([uncached]);
    await assert.rejects(processNotificationTask(center, uncached, repository, 1, 2,
      async () => { throw new Error("cache failure"); }), /cache failure/);
    assert.equal((await repository.findById(uncached.id))?.status, "sent");
    await processNotificationTask(center, uncached, repository, 2, 2);
    assert.equal(sends, 2);
  });
});


it("cancels pending tasks despite lost enqueue acknowledgements and preserves successful queue receipts", async () => {
  const { repository, queue, service } = fixture();
  const stale = notificationTask("obsolete-review"), sent = notificationTask("delivered-review");
  await repository.saveTasks([stale, sent]);
  await queue.enqueue([stale]); // Queue accepted the job, DB has no jobId yet.
  assert.equal((await service.cancel(stale.id))?.status, "cancelled");
  assert.equal(queue.jobs.has(stale.id), false);
  queue.jobs.set(sent.id, { state: "failed", attemptsMade: 2,
    result: { channel: "test", status: "sent", sentAt: later() } });
  assert.equal((await service.cancel(sent.id))?.status, "sent");
  assert.equal(queue.jobs.has(sent.id), true);
  assert.equal((await repository.query({ eventId: sent.event.id })).length, 1);
  assert.equal((await repository.query({ eventId: "unrelated-event" })).length, 0);
});
