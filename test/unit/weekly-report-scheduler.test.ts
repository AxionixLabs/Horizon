import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, it } from "node:test";
import { Queue, Worker } from "bullmq";
import type { QueueOptions, RepeatOptions, WorkerOptions } from "bullmq";
import { startWeeklyReportScheduler, WEEKLY_REPORT_SCHEDULE, weeklyReportRepeatStrategy } from "../../src/weekly-report/scheduler.js";
import type { WeeklyReportJob } from "../../src/weekly-report/scheduler.js";

const config = { driver: "redis" as const, name: "notifications", redisUrl: "redis://localhost:6379",
  attempts: 5, backoffMs: 1000, workerConcurrency: 5 };

async function fixture(initial: string) {
  let current = new Date(initial);
  let queue!: FakeQueue;
  let worker!: FakeWorker;
  const calls: string[] = [];
  const observed: WeeklyReportJob[] = [];
  const scheduled: Array<{ id: string; schedule: RepeatOptions; stage: string }> = [];
  const catchups: Array<{ name: string; data: WeeklyReportJob; id: string }> = [];
  class FakeQueue extends EventEmitter {
    constructor(name: string, readonly options: QueueOptions) {
      super(); queue = this; assert.equal(name, "notifications-weekly-reports");
    }
    async waitUntilReady() {}
    async removeJobScheduler(id: string) { assert.equal(id, "weekly-report-automation"); }
    async upsertJobScheduler(id: string, schedule: RepeatOptions, template: { data: { stage: string } }) {
      scheduled.push({ id, schedule, stage: template.data.stage });
    }
    async add(name: string, data: WeeklyReportJob, options: { jobId: string }) {
      catchups.push({ name, data, id: options.jobId });
    }
    async isPaused() { return false; }
    async getWorkersCount() { return 1; }
    async close() { calls.push("queue-close"); }
  }
  class FakeWorker extends EventEmitter {
    private resolve!: () => void;
    running = false;
    constructor(_name: string, readonly processor: (job: { data: WeeklyReportJob; opts: { prevMillis?: number } }) => Promise<unknown>,
      readonly options: WorkerOptions) {
      super(); worker = this; assert.equal(options.autorun, false);
    }
    async waitUntilReady() {}
    isRunning() { return this.running; }
    async run() {
      this.running = true;
      await new Promise<void>(resolve => { this.resolve = resolve; });
      this.running = false;
    }
    async close() { calls.push("worker-close"); this.resolve?.(); }
  }
  const scheduler = startWeeklyReportScheduler(config, async job => { observed.push(job); return "checked"; },
    { Queue: FakeQueue as unknown as typeof Queue, Worker: FakeWorker as unknown as typeof Worker }, () => current);
  await nextTurn();
  return { scheduler, queue, worker, calls, observed, scheduled, catchups, setTime(value: string) { current = new Date(value); } };
}

describe("weekly report scheduler", () => {
  it("schedules only the last workday on both the producer and Worker", async () => {
    const f = await fixture("2026-11-24T10:00:00+08:00");
    try {
      assert.deepEqual(await f.scheduler.status(), { state: "running",
        nextCheckAt: "2026-11-27T06:00:00.000Z", nextWritebackAt: "2026-11-27T08:30:00.000Z" });
      assert.deepEqual(f.scheduled, [
        { id: "weekly-report-mcp-check", schedule: WEEKLY_REPORT_SCHEDULE.check14, stage: "check_14" },
        { id: "weekly-report-mcp-writeback", schedule: WEEKLY_REPORT_SCHEDULE.writeback1630, stage: "writeback_1630" },
      ]);
      assert.equal(f.catchups.length, 0);
      for (const options of [f.queue.options, f.worker.options]) {
        const strategy = options.settings?.repeatStrategy;
        assert(strategy);
        assert.equal(await strategy(Date.parse("2026-11-24T10:00:00+08:00"), WEEKLY_REPORT_SCHEDULE.check14),
          Date.parse("2026-11-27T14:00:00+08:00"));
      }
    } finally { await f.scheduler.close(); }
    assert.deepEqual(f.calls, ["worker-close", "queue-close"]);
    assert.equal((await f.scheduler.status()).state, "stopped");
  });

  for (const [now, stage] of [
    ["2026-11-20T13:59:59+08:00", undefined],
    ["2026-11-20T14:00:00+08:00", "check_14"],
    ["2026-11-20T16:29:59+08:00", "check_14"],
    ["2026-11-20T16:30:00+08:00", "writeback_1630"],
    ["2026-11-23T17:00:00+08:00", undefined],
    ["2026-11-21T17:00:00+08:00", undefined],
    ["2026-10-10T17:00:00+08:00", "writeback_1630"],
  ] as const) {
    it(`limits startup catchup to the due checkpoint at ${now}`, async () => {
      const f = await fixture(now);
      try {
        assert.deepEqual(f.catchups, stage ? [{ name: "weekly-report-catchup",
          data: { scheduledAt: Date.parse(now), stage }, id: `weekly-report-catchup-${now.slice(0, 10)}-${stage}` }] : []);
      } finally { await f.scheduler.close(); }
    });
  }

  it("discards old daily jobs and jobs delayed into another date before reading connections", async () => {
    const f = await fixture("2026-11-23T16:30:00+08:00");
    try {
      const friday = Date.parse("2026-11-20T16:30:00+08:00");
      await f.worker.processor({ data: { stage: "writeback_1630" }, opts: { prevMillis: friday } });
      f.setTime("2026-11-27T16:30:00+08:00");
      await f.worker.processor({ data: { scheduledAt: friday }, opts: {} });
      await f.worker.processor({ data: {}, opts: {} });
      assert.deepEqual(f.observed, []);
      const scheduledAt = Date.parse("2026-11-27T16:30:00+08:00");
      await f.worker.processor({ data: { stage: "writeback_1630" }, opts: { prevMillis: scheduledAt } });
      assert.deepEqual(f.observed, [{ stage: "writeback_1630", scheduledAt }]);
    } finally { await f.scheduler.close(); }
  });

  it("reports a calendar gap instead of claiming future checkpoints are running", async () => {
    const f = await fixture("2026-11-24T10:00:00+08:00");
    try {
      f.setTime("2026-12-28T10:00:00+08:00");
      const status = await f.scheduler.status();
      assert.equal(status.state, "degraded");
      assert.match(status.error ?? "", /calendar/);
    } finally { await f.scheduler.close(); }
  });
});

describe("weekly checkpoint dates", () => {
  for (const [now, next] of [
    ["2026-11-23T16:30:00+08:00", "2026-11-27T14:00:00+08:00"],
    ["2026-11-27T14:00:00+08:00", "2026-12-04T14:00:00+08:00"],
    ["2026-09-21T10:00:00+08:00", "2026-09-24T14:00:00+08:00"],
    ["2026-10-08T10:00:00+08:00", "2026-10-10T14:00:00+08:00"],
    ["2026-09-18T14:00:00+08:00", "2026-09-20T14:00:00+08:00"],
    ["2026-02-15T10:00:00+08:00", "2026-02-28T14:00:00+08:00"],
  ]) {
    it(`computes the next weekly checkpoint after ${now}`, () => {
      assert.equal(weeklyReportRepeatStrategy(Date.parse(now!), WEEKLY_REPORT_SCHEDULE.check14), Date.parse(next!));
    });
  }
  it("moves legacy daily schedules to weekly dates and does not invent uncovered calendar years", () => {
    const millis = Date.parse("2026-11-23T10:00:00+08:00");
    for (const pattern of [WEEKLY_REPORT_SCHEDULE.writeback1630.pattern, "30 16 * * *"]) {
      assert.equal(weeklyReportRepeatStrategy(millis, { pattern }), Date.parse("2026-11-27T16:30:00+08:00"));
    }
    assert.equal(weeklyReportRepeatStrategy(millis, { pattern: "0 14 * * *" }), Date.parse("2026-11-27T14:00:00+08:00"));
    assert.equal(weeklyReportRepeatStrategy(Date.parse("2026-12-25T17:00:00+08:00"), WEEKLY_REPORT_SCHEDULE.check14), undefined);
    assert.throws(() => weeklyReportRepeatStrategy(millis, { pattern: "invalid" }), /Unsupported/);
  });
});
