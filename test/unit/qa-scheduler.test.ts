import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { Queue, Worker } from "bullmq";
import { startQaReportScheduler, QA_REPORT_SCHEDULE } from "../../src/reporting/scheduler.js";
import type { QaReportJob } from "../../src/reporting/service.js";

const config = { driver: "redis" as const, name: "notifications", redisUrl: "redis://localhost:6379",
  attempts: 5, backoffMs: 1000, workerConcurrency: 5 };

describe("QA report scheduler", () => {
  it("registers a stable Shanghai schedule, bridges durable jobs and drains the worker before closing the queue", async () => {
    const calls: string[] = [];
    let queue: FakeQueue;
    let worker: FakeWorker;
    let processJob: (job: Record<string, any>) => Promise<string>;
    class FakeQueue extends EventEmitter {
      constructor(name: string) { super(); queue = this; assert.equal(name, "notifications-qa-reports"); }
      async upsertJobScheduler(id: string, schedule: unknown, template: any) {
        assert.equal(id, "astra-qa-app-daily");
        assert.deepEqual(schedule, { pattern: "0 30 17 * * *", tz: "Asia/Shanghai" });
        assert.equal(template.opts.attempts, 3);
        calls.push("schedule");
      }
      async add(name: string, data: any, options: any) {
        assert.equal(name, "qa-digest-catchup");
        assert.equal(data.scheduledAt, Date.parse("2026-09-18T09:30:00Z"));
        assert.equal(options.jobId, "qa-app-2026-09-18");
        calls.push("catchup");
      }
      async close() { calls.push("queue-close"); }
    }
    class FakeWorker extends EventEmitter {
      constructor(_name: string, processor: typeof processJob) { super(); worker = this; processJob = processor; }
      async waitUntilReady() { calls.push("ready"); }
      async close() { calls.push("worker-close"); }
    }
    const observed: QaReportJob[] = [];
    const close = await startQaReportScheduler(config, async (job) => {
      observed.push(job);
      await job.save({ id: "event", type: "qa_digest", source: "zentao", occurredAt: "2026-09-18T09:30:00Z", dedupKey: "key",
        payload: { date: "2026-09-18", collectedAt: "2026-09-18T09:30:00Z", products: [], highlights: [] } });
      return "queued";
    }, { Queue: FakeQueue as unknown as typeof Queue, Worker: FakeWorker as unknown as typeof Worker },
    () => new Date("2026-09-18T10:00:00Z"));
    const saved: any[] = [];
    await processJob!({ opts: { prevMillis: 123, attempts: 3 }, data: {}, attemptsMade: 1,
      updateData: async (data: any) => { saved.push(data); } });
    await processJob!({ opts: {}, data: { scheduledAt: 456 }, attemptsMade: 0, updateData: async () => {} });
    await processJob!({ opts: {}, data: {}, attemptsMade: 0, updateData: async () => {} });
    assert.equal(observed[0]?.scheduledAt, 123);
    assert.equal(observed[1]?.scheduledAt, 456);
    assert(Number.isNaN(observed[2]?.scheduledAt));
    assert.equal(saved[0].event.id, "event");
    queue!.emit("error", new Error("test queue error"));
    worker!.emit("error", new Error("test worker error"));
    worker!.emit("failed", undefined, new Error("test failed job"));
    worker!.emit("completed", { id: "job" }, "queued");
    await close();
    assert.deepEqual(calls, ["ready", "schedule", "catchup", "worker-close", "queue-close"]);
  });

  it("does not enqueue startup reports before 17:30 or after 19:30 and closes resources on startup failure", async () => {
    for (const time of ["2026-09-18T09:00:00Z", "2026-09-18T12:00:00Z"]) {
      class FakeQueue extends EventEmitter {
        async upsertJobScheduler() {}
        async add() { assert.fail("must not catch up outside window"); }
        async close() {}
      }
      class FakeWorker extends EventEmitter {
        async waitUntilReady() {}
        async close() {}
      }
      const close = await startQaReportScheduler(config, async () => "queued",
        { Queue: FakeQueue as unknown as typeof Queue, Worker: FakeWorker as unknown as typeof Worker }, () => new Date(time));
      await close();
    }
    const closed: string[] = [];
    class FailingQueue extends EventEmitter {
      async upsertJobScheduler() { throw new Error("Redis unavailable"); }
      async close() { closed.push("queue"); }
    }
    class FakeWorker extends EventEmitter {
      async waitUntilReady() {}
      async close() { closed.push("worker"); }
    }
    await assert.rejects(startQaReportScheduler(config, async () => "queued",
      { Queue: FailingQueue as unknown as typeof Queue, Worker: FakeWorker as unknown as typeof Worker }), /Redis/);
    assert.deepEqual(closed, ["worker", "queue"]);
    assert.equal(QA_REPORT_SCHEDULE.tz, "Asia/Shanghai");
  });
});
