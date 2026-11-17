import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, it } from "node:test";
import { Queue, Worker } from "bullmq";
import { startWeeklyReportScheduler, WEEKLY_REPORT_SCHEDULE } from "../../src/weekly-report/scheduler.js";

const config = { driver: "redis" as const, name: "notifications", redisUrl: "redis://localhost:6379",
  attempts: 5, backoffMs: 1000, workerConcurrency: 5 };

describe("weekly report scheduler", () => {
it("registers durable 14:00 and 16:30 checkpoints, runs one worker, and drains it before closing", async () => {
    let queue!: FakeQueue;
    let worker!: FakeWorker;
    const calls: string[] = [];
    const observed: number[] = [];
    class FakeQueue extends EventEmitter {
      constructor(name: string) { super(); queue = this; assert.equal(name, "notifications-weekly-reports"); }
      async waitUntilReady() {}
      async upsertJobScheduler(id: string, schedule: unknown, template: any) {
        if (calls.length === 0) {
          assert.equal(id, "weekly-report-mcp-check");
          assert.deepEqual(schedule, WEEKLY_REPORT_SCHEDULE.check14);
          assert.equal(template.name, "weekly-report-mcp-check");
          assert.equal(template.data.stage, "check_14");
        } else {
          assert.equal(id, "weekly-report-mcp-writeback");
          assert.deepEqual(schedule, WEEKLY_REPORT_SCHEDULE.writeback1630);
          assert.equal(template.name, "weekly-report-mcp-writeback");
          assert.equal(template.data.stage, "writeback_1630");
        }
        calls.push("schedule");
      }
      async add(name: string, data: any, options: any) {
        assert.equal(name, "weekly-report-catchup");
        assert.equal(data.scheduledAt, Date.parse("2026-10-09T10:00:00.000Z"));
        assert.equal(options.jobId, "weekly-report-check-2026-10-09");
        calls.push("catchup");
      }
      async isPaused() { return false; }
      async getWorkersCount() { return 1; }
      async close() { calls.push("queue-close"); }
    }
    class FakeWorker extends EventEmitter {
      private resolve!: () => void;
      running = false;
      constructor(_name: string, readonly processor: (job: any) => Promise<unknown>, options: any) {
        super(); worker = this; assert.equal(options.autorun, false);
      }
      async waitUntilReady() {}
      isRunning() { return this.running; }
      async run() {
        this.running = true;
        calls.push("run");
        await new Promise<void>(resolve => { this.resolve = resolve; });
        this.running = false;
      }
      async close() { calls.push("worker-close"); this.resolve?.(); }
    }
    const scheduler = startWeeklyReportScheduler(config, async job => {
      observed.push(job.scheduledAt ?? Number.NaN);
      return "checked";
    }, { Queue: FakeQueue as unknown as typeof Queue, Worker: FakeWorker as unknown as typeof Worker },
    () => new Date("2026-10-09T10:00:00.000Z"));
    await nextTurn();
    assert.equal((await scheduler.status()).state, "running");
    await worker.processor({ data: { scheduledAt: 123, stage: "check_14" }, opts: {} });
    assert.deepEqual(observed, [123]);
    await scheduler.close();
    assert.deepEqual(calls, ["schedule", "schedule", "catchup", "run", "worker-close", "queue-close"]);
    assert.equal((await scheduler.status()).state, "stopped");
    void queue;
  });
});
