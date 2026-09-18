import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate as nextTurn, setTimeout as delay } from "node:timers/promises";
import { describe, it } from "node:test";
import { Queue, Worker } from "bullmq";
import { startQaReportScheduler, QA_REPORT_SCHEDULE } from "../../src/reporting/scheduler.js";
import type { QaReportJob } from "../../src/reporting/service.js";

const config = { driver: "redis" as const, name: "notifications", redisUrl: "redis://localhost:6379",
  attempts: 5, backoffMs: 1000, workerConcurrency: 5 };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness(options: { ready?: Promise<void>; time?: string; registrationFailures?: number } = {}) {
  const calls: string[] = [];
  const observed: QaReportJob[] = [];
  const saved: any[] = [];
  let queue!: FakeQueue;
  let worker!: FakeWorker;
  let processJob!: (job: Record<string, any>) => Promise<string>;
  let failures = options.registrationFailures ?? 0;
  class FakeQueue extends EventEmitter {
    paused = false;
    workers = 1;
    unavailable = false;
    probing?: Promise<number>;
    constructor(name: string) { super(); queue = this; assert.equal(name, "notifications-qa-reports"); }
    async waitUntilReady() { await options.ready; }
    async upsertJobScheduler(id: string, schedule: unknown, template: any) {
      calls.push("schedule");
      assert.equal(id, "astra-qa-app-daily");
      assert.deepEqual(schedule, { pattern: "0 30 17 * * *", tz: "Asia/Shanghai" });
      assert.equal(template.opts.attempts, 3);
      if (failures-- > 0) throw new Error("registration unavailable");
    }
    async add(name: string, data: any, opts: any) {
      assert.equal(name, "qa-digest-catchup");
      assert.equal(data.scheduledAt, Date.parse("2026-09-18T09:30:00Z"));
      assert.equal(opts.jobId, "qa-app-2026-09-18");
      calls.push("catchup");
    }
    async isPaused() { return this.paused; }
    async getWorkersCount() {
      if (this.unavailable) throw new Error("private Redis detail");
      return this.probing ?? this.workers;
    }
    async close() { calls.push("queue-close"); }
  }
  class FakeWorker extends EventEmitter {
    running = false;
    stopped = deferred();
    drain?: Promise<void>;
    force?: boolean;
    constructor(_name: string, processor: typeof processJob, opts: any) {
      super(); worker = this; processJob = processor; assert.equal(opts.autorun, false);
    }
    async waitUntilReady() { await options.ready; }
    isRunning() { return this.running; }
    async run() {
      assert.equal(this.running, false, "must not start overlapping workers");
      this.running = true;
      this.stopped = deferred();
      calls.push("run");
      try { await this.stopped.promise; }
      finally { this.running = false; }
    }
    async close(force: boolean) {
      this.force = force;
      calls.push("worker-close");
      await this.drain;
      this.stopped.resolve();
    }
  }
  const scheduler = startQaReportScheduler(config, async (job) => {
    observed.push(job);
    await job.save({ id: "event", type: "qa_digest", source: "zentao", occurredAt: "2026-09-18T09:30:00Z", dedupKey: "key",
      payload: { date: "2026-09-18", collectedAt: "2026-09-18T09:30:00Z", products: [], highlights: [] } });
    return "queued";
  }, { Queue: FakeQueue as unknown as typeof Queue, Worker: FakeWorker as unknown as typeof Worker },
  () => new Date(options.time ?? "2026-09-18T10:00:00Z"));
  return { scheduler, queue, worker, calls, observed, saved,
    process: (opts: Record<string, any>, data = {}) => processJob({ opts, data, attemptsMade: 1,
      updateData: async (value: any) => { saved.push(value); } }) };
}

describe("QA report scheduler", () => {
  it("registers one Shanghai schedule, bridges durable jobs and drains the worker before closing the queue", async () => {
    const h = harness();
    await nextTurn();
    assert.equal((await h.scheduler.status()).state, "running");
    await h.process({ prevMillis: 123, attempts: 3 });
    await h.process({}, { scheduledAt: 456 });
    await h.process({});
    assert.equal(h.observed[0]?.scheduledAt, 123);
    assert.equal(h.observed[1]?.scheduledAt, 456);
    assert(Number.isNaN(h.observed[2]?.scheduledAt));
    assert.equal(h.saved[0].event.id, "event");
    h.queue.emit("error", new Error("test queue error"));
    h.worker.emit("failed", undefined, new Error("test failed job"));
    h.worker.emit("completed", { id: "job" }, "queued");
    const drain = deferred();
    h.worker.drain = drain.promise;
    const close = h.scheduler.close();
    assert.equal(h.scheduler.close(), close);
    assert.equal((await h.scheduler.status()).state, "stopping");
    assert.equal(h.calls.includes("queue-close"), false);
    drain.resolve();
    await close;
    assert.equal(h.worker.force, false);
    assert.deepEqual(h.calls, ["schedule", "catchup", "run", "worker-close", "queue-close"]);
    assert.equal((await h.scheduler.status()).state, "stopped");
  });

  it("returns immediately while Redis is connecting and cancels startup without resurrecting a worker", async () => {
    const ready = deferred();
    const h = harness({ ready: ready.promise });
    assert.equal((await h.scheduler.status()).state, "starting");
    await h.scheduler.close();
    ready.resolve();
    await nextTurn();
    assert.equal(h.worker.force, true);
    assert.deepEqual(h.calls, ["worker-close", "queue-close"]);
    assert.equal((await h.scheduler.status()).state, "stopped");
  });

  it("recovers registration after Redis returns and cancels retry timers on shutdown", async () => {
    const h = harness({ registrationFailures: 1 });
    await nextTurn();
    assert.equal((await h.scheduler.status()).state, "retrying");
    await delay(1_100);
    assert.equal((await h.scheduler.status()).state, "running");
    assert.equal(h.calls.filter((call) => call === "run").length, 1);
    await h.scheduler.close();

    const unavailable = harness({ registrationFailures: 10 });
    await nextTurn();
    await unavailable.scheduler.close();
    await delay(1_100);
    assert.equal(unavailable.calls.filter((call) => call === "schedule").length, 1);
  });

  it("reports a lost or paused queue as degraded and recognizes recovery without a restart", async () => {
    const h = harness();
    await nextTurn();
    h.queue.unavailable = true;
    const failed = await h.scheduler.status();
    assert.equal(failed.state, "degraded");
    assert.doesNotMatch(JSON.stringify(failed), /private Redis/);
    h.queue.unavailable = false;
    h.queue.paused = true;
    assert.equal((await h.scheduler.status()).state, "degraded");
    h.queue.paused = false;
    h.queue.workers = 0;
    assert.equal((await h.scheduler.status()).state, "degraded");
    h.queue.workers = 1;
    assert.equal((await h.scheduler.status()).state, "running");
    h.queue.probing = new Promise(() => {});
    const pending = h.scheduler.status();
    await h.scheduler.close();
    assert.notEqual((await pending).state, "running");
  });

  it("restarts an exited run loop and does not catch up outside the delivery window", async () => {
    const h = harness({ time: "2026-09-18T09:00:00Z" });
    await nextTurn();
    h.worker.stopped.resolve();
    await nextTurn();
    assert.equal((await h.scheduler.status()).state, "retrying");
    await delay(1_100);
    assert.equal((await h.scheduler.status()).state, "running");
    assert.equal(h.calls.includes("catchup"), false);
    await h.scheduler.close();
    const late = harness({ time: "2026-09-18T12:00:00Z" });
    await nextTurn();
    assert.equal(late.calls.includes("catchup"), false);
    await late.scheduler.close();
    assert.equal(QA_REPORT_SCHEDULE.tz, "Asia/Shanghai");
  });
});
