import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { it } from "node:test";
import { Pool } from "pg";
import { Queue } from "bullmq";
import { PostgresDatabase } from "../../src/storage/database.js";
import { PostgresNotificationTaskRepository } from "../../src/notifications/repository.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";
import { BullMqNotificationQueue } from "../../src/notifications/bullmq-queue.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { NotificationService } from "../../src/notifications/queue.js";
import { createNotificationWorker } from "../../src/notifications/worker.js";
import { notificationTask } from "../helpers/notification-fixture.js";
import type { DeliveryResult, NotificationTask } from "../../src/notifications/types.js";

const databaseUrl = process.env.RELAYHUB_TEST_DATABASE_URL, redisUrl = process.env.RELAYHUB_TEST_REDIS_URL;
const enabled = Boolean(databaseUrl && redisUrl);

it("recovers notification crashes and protects final receipts using real PostgreSQL and Redis in an isolated schema and queue",
  { skip: !enabled, timeout: 30_000 }, async t => {
    const nonce = randomUUID().replaceAll("-", ""), schema = `relayhub_verify_${nonce}`;
    const root = new Pool({ connectionString: databaseUrl!, max: 1 });
    const scoped = new URL(databaseUrl!); scoped.searchParams.set("options", `-c search_path=${schema}`);
    const database = new PostgresDatabase(scoped.href);
    const config = { driver: "redis" as const, name: `verify_${nonce}`, redisUrl: redisUrl!,
      attempts: 2, backoffMs: 10, workerConcurrency: 1 };
    const rawQueue = new Queue<NotificationTask, DeliveryResult>(config.name, { connection: { url: redisUrl! }, prefix: "relayhub" });
    const queue = new BullMqNotificationQueue(config, rawQueue);
    const repository = new PostgresNotificationTaskRepository(database);
    let sends = 0;
    const center = new NotificationCenter([{ name: "test", async send() {
      sends++; return { channel: "test", status: "sent" as const, sentAt: new Date().toISOString() };
    } }]);
    let worker: ReturnType<typeof createNotificationWorker> | undefined;
    const service = new NotificationService(new NotificationRuleEngine([]), queue, repository);
    const cutoff = () => new Date(Date.now() + 1000).toISOString();
    const until = async (condition: () => Promise<boolean>) => {
      for (let attempt = 0; attempt < 150; attempt++) { if (await condition()) return; await setTimeout(25); }
      assert.fail("notification state did not settle");
    };
    try {
      await root.query(`CREATE SCHEMA "${schema}"`);
      await database.initialize();
      assert.equal((await database.query("SELECT max(version) AS version FROM schema_migrations")).rows[0]?.version, 11);
      const saved = notificationTask("save-before-queue");
      await repository.saveTasks([saved]);
      worker = createNotificationWorker(config, center, repository); await worker.waitUntilReady();
      await service.recover(cutoff());
      await until(async () => (await repository.findById(saved.id))?.status === "sent");
      assert.equal(sends, 1);
      await repository.markEnqueueFailed([saved.id], "late acknowledgement error");
      await repository.recordQueueResults([{ taskId: saved.id, channel: "test", jobId: saved.id, status: "queued", recordedAt: cutoff() }]);
      assert.equal((await repository.findById(saved.id))?.status, "sent");
      const canonical = await repository.saveTasks([{ ...saved, id: "new-stable-id", message: { title: "changed", markdown: "changed" } }]);
      assert.deepEqual(canonical, [saved]);
      const legacyStable = { ...notificationTask("legacy-stable"), dedupKey: "test-rule:test:source-event" };
      await repository.saveTasks([legacyStable]);
      const regenerated = { ...notificationTask("regenerated-stable"),
        event: { ...legacyStable.event, id: "regenerated-event" }, dedupKey: legacyStable.dedupKey,
        message: { title: "changed", markdown: "changed" } };
      assert.deepEqual(await repository.saveTasks([regenerated]), [legacyStable]);
      const replay = await rawQueue.add("test", saved, { jobId: `replay-${nonce}` });
      await until(async () => (await replay.getState()) === "completed");
      assert.equal(sends, 1);
      await worker.close(); worker = undefined;

      const obsolete = notificationTask("obsolete-review");
      await repository.saveTasks([obsolete]);
      await queue.enqueue([obsolete]); // Simulate losing the database enqueue acknowledgement.
      assert.equal((await repository.query({ eventId: obsolete.event.id })).length, 1);
      assert.equal((await repository.query({ eventId: "absent-event" })).length, 0);
      assert.equal((await service.cancel(obsolete.id))?.status, "cancelled");
      assert.equal(await rawQueue.getJob(obsolete.id), undefined);

      // A successful external send followed by repeated database write failures must not send twice.
      const receipt = notificationTask("receipt-before-database");
      await repository.saveTasks([receipt]);
      const failedWrites = t.mock.method(repository, "recordDelivery", async () => { throw new Error("simulated receipt write failure"); });
      worker = createNotificationWorker(config, center, repository); await worker.waitUntilReady();
      await queue.enqueue([receipt]);
      await until(async () => (await rawQueue.getJob(receipt.id))?.getState().then(state => state === "failed") ?? false);
      await worker.close(); worker = undefined;
      failedWrites.mock.restore();
      assert.equal(sends, 2);
      const beforeRecovery = sends;
      await service.recover(cutoff());
      assert.equal((await repository.findById(receipt.id))?.status, "sent");
      assert.equal(sends, beforeRecovery);

      const interrupted = notificationTask("interrupted"), failed = notificationTask("enqueue-failed"), expired = notificationTask("expired");
      await repository.saveTasks([interrupted, failed, expired]);
      await repository.markProcessing(interrupted.id, 1);
      await repository.recordQueueResults([{ taskId: interrupted.id, channel: "test", status: "queued", recordedAt: cutoff() }]);
      assert.equal((await repository.findById(interrupted.id))?.status, "processing");
      await repository.markEnqueueFailed([failed.id], "Redis unavailable");
      assert.equal((await service.failures()).some(record => record.task.id === failed.id), true);
      await repository.recordDelivery(expired.id, { channel: "test", status: "skipped", reason: "notification expired", sentAt: cutoff() }, 1, false);
      assert.equal((await service.metrics()).expired, 1);
      assert.equal((await service.metrics()).sent, 2);
      const attempts = (await repository.findById(expired.id))?.deliveries?.length;
      await repository.recordDelivery(expired.id, { channel: "test", status: "sent", sentAt: cutoff() }, 2, false);
      assert.equal((await repository.findById(expired.id))?.deliveries?.length, attempts);
    } finally {
      await worker?.close();
      await rawQueue.obliterate({ force: true }); await queue.close();
      await database.close();
      await root.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await root.end();
    }
  });
