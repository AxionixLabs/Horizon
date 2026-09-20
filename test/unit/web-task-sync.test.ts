import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DomainEvent } from "../../src/events/types.js";
import { InMemoryWebTaskSyncRepository } from "../../src/task-sync/repository.js";
import { WebTaskSyncService } from "../../src/task-sync/service.js";
import { formatWebTasks, type WebTaskBatch } from "../../src/task-sync/tasks.js";
import { syncConfig, task } from "../helpers/web-task-fixture.js";

const signal = () => new AbortController().signal;
describe("Web task incremental sync", () => {
  it("baselines once, retains IDs across days/restarts, and reports edits without repeating unchanged tasks", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-20T08:00:00Z") });
    const repository = new InMemoryWebTaskSyncRepository();
    let tasks = [task("a"), task("b")];
    const source = { collect: async () => tasks };
    const emitted: DomainEvent<WebTaskBatch>[] = [];
    const publish = async (event: DomainEvent<WebTaskBatch>) => { emitted.push(event); };
    const first = new WebTaskSyncService(syncConfig, source, repository, publish);
    const preview = await first.preview(signal());
    assert.equal(preview.baselinePending, true);
    assert.equal(preview.sendsMessage, false);
    assert.equal((await first.status()).initialized, false);
    assert.equal(await first.poll(signal()), "baseline");
    assert.equal(emitted.length, 0);
    tasks = [task("b"), task("c")];
    await first.poll(signal());
    assert.deepEqual(emitted[0]?.payload.tasks.map(task => task.id), ["c"]);
    t.mock.timers.setTime(new Date("2026-09-21T08:00:00Z").getTime());
    const restarted = new WebTaskSyncService(syncConfig, source, repository, publish);
    tasks = [{ ...task("a"), name: "重新命名" }, task("c"), task("d")];
    assert.equal((await restarted.preview(signal())).newTasks, 1);
    await restarted.poll(signal());
    await restarted.poll(signal());
    assert.equal(emitted.length, 2);
    assert.deepEqual(emitted[1]?.payload.tasks.map(task => task.id), ["a", "d"]);
    assert.deepEqual(emitted[1]?.payload.tasks[0]?.change, { kind: "updated", fields: ["任务名称"] });
    assert.equal((await restarted.status()).knownTasks, 4);
    assert.equal((await restarted.preview(signal())).message, undefined);
  });

  it("keeps a durable outbox and retries the same event after an enqueue failure", async () => {
    const repository = new InMemoryWebTaskSyncRepository();
    let tasks = [task("old")];
    let fail = true;
    const events: DomainEvent<WebTaskBatch>[] = [];
    const publish = async (event: DomainEvent<WebTaskBatch>) => { events.push(event); if (fail) throw new Error("Redis down"); };
    const source = { collect: async () => tasks };
    const service = new WebTaskSyncService(syncConfig, source, repository, publish);
    await service.poll(signal());
    tasks = [...tasks, task("new")];
    await assert.rejects(service.poll(signal()), /Redis down/);
    assert.equal((await service.status()).pendingBatches, 1);
    fail = false;
    await new WebTaskSyncService(syncConfig, source, repository, publish).poll(signal());
    assert.equal(events.length, 2);
    assert.equal(events[0]?.id, events[1]?.id);
    assert.equal(events[0]?.dedupKey, events[1]?.dedupKey);
    assert.equal((await service.status()).pendingBatches, 0);
  });

  it("does not initialize or advance progress after a failed complete scan", async () => {
    const repository = new InMemoryWebTaskSyncRepository();
    let fail = true;
    const source = { collect: async () => { if (fail) throw new Error("page 2 failed"); return [task("a")]; } };
    const service = new WebTaskSyncService(syncConfig, source, repository, async () => assert.fail("must not notify"));
    await assert.rejects(service.poll(signal()), /page 2 failed/);
    assert.equal((await service.status()).initialized, false);
    fail = false;
    await service.poll(signal());
    const previous = await service.status();
    fail = true;
    await assert.rejects(service.poll(signal()), /page 2 failed/);
    assert.deepEqual(await service.status(), previous);
  });

  it("serializes shared-source scans and releases locks on failure", async () => {
    const repository = new InMemoryWebTaskSyncRepository();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const service = new WebTaskSyncService(syncConfig, { collect: async () => { await gate; return []; } }, repository, async () => {});
    const first = service.poll(signal());
    assert.equal(await service.poll(signal()), "busy");
    release();
    assert.equal(await first, "baseline");
    assert.equal(await service.poll(signal()), "scanned");
  });

  it("splits large imports, bounds content and renders plain task text without mentions", async () => {
    const repository = new InMemoryWebTaskSyncRepository();
    let tasks = [] as ReturnType<typeof task>[];
    const events: DomainEvent<WebTaskBatch>[] = [];
    const service = new WebTaskSyncService(syncConfig, { collect: async () => tasks }, repository, async event => { events.push(event); });
    await service.poll(signal());
    tasks = Array.from({ length: 11 }, (_, index) => ({ ...task(String(index)), details: "长内容".repeat(1000) + "@所有人" }));
    await service.poll(signal());
    assert.deepEqual(events.map(event => event.payload.tasks.length), [5, 5, 1]);
    for (const event of events) {
      const message = formatWebTasks(event.payload);
      assert.equal(message.atAll, false);
      assert(Buffer.byteLength(message.markdown) < 10_000);
    }
    const blank = formatWebTasks({ tasks: [{ id: "a", name: "[链接](x) @所有人", system: "", status: "", details: "" }],
      tableUrl: "https://table.test/", detectedAt: "2026-09-20" });
    assert.match(blank.markdown, /未填写/);
    assert.match(blank.markdown, /详见任务表/);
    assert.doesNotMatch(blank.markdown, /@所有人|\[链接\]\(x\)/);
  });
});
