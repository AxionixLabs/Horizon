import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EventBus } from "../../src/events/event-bus.js";
import type { DomainEvent } from "../../src/events/types.js";
import { NotificationCenter, NotificationDeliveryError } from "../../src/notifications/notification-center.js";
import { InlineNotificationQueue, NotificationService } from "../../src/notifications/queue.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import type { NotificationChannel, NotificationRule } from "../../src/notifications/types.js";

function event(overrides: Partial<DomainEvent> = {}): DomainEvent {
  return {
    id: "event-1",
    type: "push",
    source: "github",
    occurredAt: "2026-01-01T00:00:00.000Z",
    repository: "relayhub",
    branch: "main",
    actor: "alice",
    commit: "abcdef12",
    dedupKey: "github:push:relayhub:abcdef12",
    payload: {},
    ...overrides,
  };
}

function rule(overrides: Partial<NotificationRule> = {}): NotificationRule {
  return {
    id: "push-rule",
    name: "Push rule",
    eventTypes: ["push"],
    channels: ["test"],
    dedupWindowMs: 60_000,
    render: () => ({ title: "Push", markdown: "push" }),
    ...overrides,
  };
}

describe("notification architecture", () => {
  it("publishes events to wildcard and typed subscribers", async () => {
    const bus = new EventBus();
    const received: string[] = [];
    bus.subscribe("*", (item) => { received.push(`all:${item.type}`); });
    bus.subscribe("push", (item) => { received.push(`push:${item.repository}`); });

    await bus.publish(event());

    assert.deepEqual(received, ["all:push", "push:relayhub"]);
  });

  it("matches rules and skips duplicate deliveries inside the dedup window", async () => {
    const delivered: string[] = [];
    const channel: NotificationChannel = {
      name: "test",
      async send(message) {
        delivered.push(message.markdown);
        return { channel: "test", status: "sent", sentAt: new Date().toISOString() };
      },
    };
    const center = new NotificationCenter([channel]);
    const service = new NotificationService(
      new NotificationRuleEngine([rule()]),
      new InlineNotificationQueue(center),
    );

    const first = await service.handle(event());
    const second = await service.handle(event({ id: "event-2" }));

    assert.equal(delivered.length, 1);
    assert.equal(first[0]?.status, "sent");
    assert.equal(second[0]?.status, "skipped");
  });

  it("uses the durable event identity for task ids across regenerated ingress ids", () => {
    const engine = new NotificationRuleEngine([rule()]);
    const first = engine.evaluate(event({ id: "ingress-1" }))[0]!;
    const retry = engine.evaluate(event({ id: "ingress-2" }))[0]!;
    assert.equal(first.id, retry.id);
    assert.equal(first.dedupKey, retry.dedupKey);
  });

  it("does not deliver a rule for a non-matching branch", async () => {
    let calls = 0;
    const channel: NotificationChannel = {
      name: "test",
      async send() {
        calls += 1;
        return { channel: "test", status: "sent", sentAt: new Date().toISOString() };
      },
    };
    const center = new NotificationCenter([channel]);
    const service = new NotificationService(
      new NotificationRuleEngine([rule({ branches: ["release"] })]),
      new InlineNotificationQueue(center),
    );

    const result = await service.handle(event());

    assert.deepEqual(result, []);
    assert.equal(calls, 0);
  });

  it("surfaces channel failures to the webhook boundary", async () => {
    const channel: NotificationChannel = {
      name: "test",
      async send() { throw new Error("channel unavailable"); },
    };
    const center = new NotificationCenter([channel]);
    const service = new NotificationService(
      new NotificationRuleEngine([rule({ dedupWindowMs: 0 })]),
      new InlineNotificationQueue(center),
    );

    await assert.rejects(service.handle(event()), (error: unknown) => {
      assert(error instanceof NotificationDeliveryError);
      assert.equal(error.results[0]?.status, "failed");
      assert.match(error.results[0]?.error ?? "", /channel unavailable/);
      return true;
    });
  });

  it("reports rules that target an unconfigured channel", async () => {
    const center = new NotificationCenter([]);
    const service = new NotificationService(
      new NotificationRuleEngine([rule({ channels: ["missing"] })]),
      new InlineNotificationQueue(center),
    );

    await assert.rejects(service.handle(event()), (error: unknown) => {
      assert(error instanceof NotificationDeliveryError);
      assert.match(error.results[0]?.error ?? "", /not configured/);
      return true;
    });
  });
});
