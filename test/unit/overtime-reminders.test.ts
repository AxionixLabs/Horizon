import assert from "node:assert/strict";
import { it } from "node:test";
import { createOvertimeReminderModule, OvertimeReminderScheduler } from "../../src/overtime/reminder-module.js";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createEventHistoryModule } from "../../src/events/module.js";
import { InMemoryEventRepository } from "../../src/events/repository.js";
import { formatOvertimeReminder, overtimeNotificationRules, overtimeReminderEvent } from "../../src/overtime/notification-rules.js";
import { CHINA_CALENDAR } from "../../src/integrations/work-calendar.js";
import type { DomainEvent } from "../../src/events/types.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { InlineNotificationQueue, NotificationService } from "../../src/notifications/queue.js";
import { NotificationCenter } from "../../src/notifications/notification-center.js";

const publicUrl = "https://relay.example/management", calendar = () => ({ forYear: async () => CHINA_CALENDAR, close: async () => undefined });
it("exposes an administrator-only scheduler status, audits its event and cleans up routes", async () => {
  const runtime = new RelayRuntime().register(createEventHistoryModule(new InMemoryEventRepository()))
    .register(createOvertimeReminderModule({ enabled: false, publicUrl }));
  try {
    await runtime.initialize();
    const route = runtime.http.resolve("GET", "/api/v1/overtime/reminders/status")!;
    assert.equal(route.access, "authenticated"); assert.deepEqual(route.requiredPermissions, ["notification:manage"]);
    const event = overtimeReminderEvent("2026-12-02", publicUrl); await runtime.events.publish(event);
    const records = await runtime.capabilities.invoke("audit.events.query", { type: "overtime_reminder" }) as DomainEvent[];
    assert.equal(records[0]!.id, event.id);
  } finally { await runtime.dispose(); }
  assert.equal(runtime.http.resolve("GET", "/api/v1/overtime/reminders/status"), undefined);
});
it("renders the approved card for AstraQA with everyone mentioned and one separate browser action", () => {
  const event = overtimeReminderEvent("2026-12-02", publicUrl), tasks = new NotificationRuleEngine(overtimeNotificationRules()).evaluate(event);
  assert.equal(tasks.length, 1); assert.equal(tasks[0]!.channel, "dingtalk");
  const message = tasks[0]!.message; assert.equal(message.atAll, true); assert.equal(message.actions?.length, 1);
  assert.deepEqual(message.actions![0], { title: "填写加班记录", url: `${publicUrl}#overtime`, openIn: "browser" });
  assert.match(message.markdown, /---/); assert.doesNotMatch(message.markdown, /通知样式测试|http/);
  assert.equal(message.expiresAt, "2026-12-02T09:45:00.000Z");
  assert.throws(() => formatOvertimeReminder({ date: "2026-12-02", publicUrl: "javascript:alert(1)" }));
  assert.throws(() => formatOvertimeReminder({ date: "invalid", publicUrl }));
});
it("sends at Shanghai 17:15 on normal and adjusted workdays, skips holidays, weekends and outside the window", async () => {
  for (const [timestamp, expected] of [["2026-12-02T17:14:59+08:00", 0], ["2026-12-02T17:15:00+08:00", 1],
    ["2026-12-02T17:44:59+08:00", 1], ["2026-12-02T17:45:00+08:00", 0], ["2026-12-05T17:15:00+08:00", 0],
    ["2026-10-01T17:15:00+08:00", 0], ["2026-10-10T17:15:00+08:00", 1]] as const) {
    const events: DomainEvent[] = [], scheduler = new OvertimeReminderScheduler({ enabled: true, publicUrl }, calendar(), async event => { events.push(event); }, () => new Date(timestamp));
    await Promise.all([scheduler.tick(), scheduler.tick()]); await scheduler.tick(); assert.equal(events.length, expected, timestamp); await scheduler.close();
  }
});
it("retries failed enqueue with the same event and does not resend after a scheduler restart", async () => {
  const now = () => new Date("2026-12-02T17:15:00+08:00"), seen: string[] = []; let failed = true;
  const scheduler = new OvertimeReminderScheduler({ enabled: true, publicUrl }, calendar(), async event => { seen.push(event.id); if (failed) { failed = false; throw new Error("offline"); } }, now);
  await scheduler.tick(); assert.equal(scheduler.status().state, "failed"); await scheduler.tick(); assert.deepEqual(seen, [seen[0], seen[0]]); await scheduler.close();
  // Frozen dates in the test are in the past, so remove expiry solely in this test's fake delivery rule.
  let deliveries = 0; const repository = new InMemoryNotificationTaskRepository();
  const rules = overtimeNotificationRules().map(rule => ({ ...rule, render: (event: DomainEvent) => ({ ...rule.render(event), expiresAt: undefined }) }));
  const service = new NotificationService(new NotificationRuleEngine(rules), new InlineNotificationQueue(new NotificationCenter([{ name: "dingtalk", send: async () => {
    deliveries++; return { channel: "dingtalk", status: "sent", sentAt: now().toISOString() };
  } }])), repository);
  for (let i = 0; i < 2; i++) {
    const host = new OvertimeReminderScheduler({ enabled: true, publicUrl }, calendar(), async event => { await service.handle(event); }, now);
    await host.tick(); await host.close();
  }
  assert.equal(deliveries, 1); assert.equal((await repository.query({ statuses: ["sent"] })).length, 1);
});
it("fails closed for unknown calendars and fences late calendar reads during shutdown or expiry", async () => {
  let sent = 0;
  const missing = new OvertimeReminderScheduler({ enabled: true, publicUrl }, { forYear: async () => { throw new Error("no calendar"); }, close: async () => undefined }, async () => { sent++; }, () => new Date("2027-01-04T17:15:00+08:00"));
  await missing.tick(); assert.equal(missing.status().state, "failed"); await missing.close();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const host = new OvertimeReminderScheduler({ enabled: true, publicUrl }, { forYear: async () => { await gate; return CHINA_CALENDAR; }, close: async () => { release(); } }, async () => { sent++; }, () => new Date("2026-12-02T17:15:00+08:00"));
  const running = host.tick(); await host.close(); await running; assert.equal(sent, 0);
  let current = new Date("2026-12-02T17:15:00+08:00");
  const expired = new OvertimeReminderScheduler({ enabled: true, publicUrl }, { ...calendar(), forYear: async () => { current = new Date("2026-12-02T17:46:00+08:00"); return CHINA_CALENDAR; } }, async () => { sent++; }, () => current);
  await expired.tick(); assert.equal(sent, 0); await expired.close();
});
