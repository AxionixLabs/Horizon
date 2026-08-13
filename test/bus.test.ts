import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NotificationBus } from "../src/bus.js";
import { MemoryQueue, MemoryRepository } from "./fakes.js";

const webhook = { id: "00000000-0000-4000-8000-000000000001", name: "test", key: "test",
  secret: "secret", enabled: true, channelIds: ["a", "b"], eventAllowlist: [] };

describe("notification bus", () => {
  it("fans out to channels and deduplicates", async () => {
    const repository = new MemoryRepository();
    const queue = new MemoryQueue();
    const bus = new NotificationBus(repository, queue);
    const first = await bus.publish(webhook, { title: "Alert", body: "Down", dedupKey: "incident-1" });
    const second = await bus.publish(webhook, { title: "Alert", body: "Down", dedupKey: "incident-1" });
    assert.equal(first.queued, 2);
    assert.equal(second.duplicate, true);
    assert.equal(queue.jobs.length, 2);
    assert.equal(repository.deliveries.length, 2);
  });
});
