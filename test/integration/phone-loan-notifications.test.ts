import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import type { DomainEvent } from "../../src/events/types.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { PHONE_LOAN_GROUP_CHANNEL, type PhoneLoanNotificationConfig } from "../../src/phone-loans/config.js";
import { createPhoneLoanModule } from "../../src/phone-loans/module.js";
import { phoneLoanNotificationRules } from "../../src/phone-loans/notification-rules.js";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";
import type { PhoneLoanEvent } from "../../src/phone-loans/types.js";

const groupRules: PhoneLoanNotificationConfig = {
  enabled: true, link: "https://relay.test/management/#assets",
  group: { accessToken: "token", secret: "secret" },
};

async function setupService(clock: () => Date) {
  const templates = new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository());
  const service = new PhoneLoanService(new InMemoryPhoneLoanRepository(), templates, clock,
    { notificationsEnabled: true, groupChannelAvailable: true });
  const page = await templates.page();
  const overdue = page.templates.find(template => template.key === "overdue")!;
  await templates.save("overdue", { title: overdue.title, body: overdue.body, frequency: { mode: "every_n", n: 1 } }, "admin");
  return { service, templates };
}

it("checks at Shanghai 17:00 on working dates and sends one overdue group summary with all users", async t => {
  const directory = await mkdtemp(join(tmpdir(), "horizon-phone-calendar-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calendarFile = join(directory, "calendar.json");
  await writeFile(calendarFile, JSON.stringify({ years: [2026], holidays: ["2026-12-07"], workdays: ["2026-12-06"] }));
  const config: PhoneLoanNotificationConfig = { ...groupRules, calendarFile };
  const engine = new NotificationRuleEngine(phoneLoanNotificationRules(config));
  const cases = [
    { now: "2026-12-04T08:59:59Z", expected: 0 },
    { now: "2026-12-05T09:00:00Z", expected: 0 },
    { now: "2026-12-06T09:00:00Z", expected: 1 },
    { now: "2026-12-07T09:00:00Z", expected: 0 },
    { now: "2026-12-08T09:00:00Z", expected: 1 },
  ];
  for (const { now, expected } of cases) {
    const clock = () => new Date(now);
    const { service, templates } = await setupService(clock);
    const first = await service.create({ brand: "甲", model: "型号一" }, "admin");
    const second = await service.create({ brand: "乙", model: "型号二" }, "admin");
    await service.borrow(first.id,
      { version: first.version, borrowType: "external", userId: "user-one", dueDate: "2026-12-02" }, "admin");
    await service.borrow(second.id,
      { version: second.version, borrowType: "external", userId: "user-two", dueDate: "2026-12-02" }, "admin");
    for (const event of await service.pending()) await service.markDispatched(event.id);

    const observed: DomainEvent<PhoneLoanEvent>[] = [];
    let completeTick!: () => void;
    const tick = new Promise<void>(resolve => { completeTick = resolve; });
    const pending = service.pending.bind(service);
    service.pending = async () => {
      const events = await pending();
      if (events.length === 0) completeTick();
      return events;
    };
    const mark = service.markDispatched.bind(service);
    service.markDispatched = async id => {
      await mark(id);
      if ((await pending()).length === 0) completeTick();
    };
    const runtime = new RelayRuntime();
    runtime.events.subscribe("phone_loan", event => { observed.push(event as DomainEvent<PhoneLoanEvent>); });
    runtime.register(createPhoneLoanModule(service, templates, { listPersonnel: async () => [] }, config, clock));
    try {
      await runtime.initialize();
      await Promise.race([tick, new Promise((_, reject) => {
        const timeout = setTimeout(() => reject(new Error("Phone loan scheduler did not complete startup tick")), 3000);
        timeout.unref();
      })]);
      assert.equal(observed.length, expected, now);
      if (!expected) continue;
      const tasks = observed.flatMap(event => engine.evaluate(event));
      assert.equal(tasks.length, 1);
      const group = tasks[0]!;
      assert.equal(group.channel, PHONE_LOAN_GROUP_CHANNEL);
      assert.deepEqual(group.message.atUserIds, ["user-one", "user-two"]);
      assert.match(group.message.markdown, /型号一[\s\S]*型号二/);
      assert.match(group.message.markdown, /超期提醒/);
      assert.equal(group.message.actions?.[0]?.url, config.link);
      assert.equal(group.message.actions?.[0]?.title, "查看资产台账");
    } finally {
      await runtime.dispose();
    }
  }
});

it("sends borrow notices to the group and @s the borrower", async () => {
  const now = new Date("2026-11-30T16:02:00.000Z");
  const { service } = await setupService(() => now);
  const asset = await service.create({ brand: "甲", model: "型号一" }, "admin");
  await service.borrow(asset.id,
    { version: asset.version, borrowType: "external", userId: "user-one", dueDate: "2026-12-02" }, "admin");
  const [event] = await service.pending();
  const domainEvent: DomainEvent<PhoneLoanEvent> = { id: event!.id, type: "phone_loan", source: "api",
    occurredAt: now.toISOString(), dedupKey: event!.id, payload: event! };
  const tasks = new NotificationRuleEngine(phoneLoanNotificationRules(groupRules)).evaluate(domainEvent);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.channel, PHONE_LOAN_GROUP_CHANNEL);
  assert.deepEqual(tasks[0]?.message.atUserIds, ["user-one"]);
  assert.match(tasks[0]!.message.markdown, /型号一/);
  assert.equal(tasks[0]?.message.actions?.[0]?.title, "查看资产台账");
});

it("returning clears the loan without creating an outbox event", async () => {
  const now = new Date("2026-11-30T16:02:00.000Z");
  const { service } = await setupService(() => now);
  const asset = await service.create({ brand: "甲", model: "型号一" }, "admin");
  const borrowed = await service.borrow(asset.id,
    { version: asset.version, borrowType: "external", userId: "user-one", dueDate: "2026-12-02" }, "admin");
  for (const event of await service.pending()) await service.markDispatched(event.id);
  const returned = await service.return(asset.id, borrowed.version, "admin");
  assert.equal(returned.userId, undefined);
  assert.equal(returned.borrowType, undefined);
  assert.deepEqual(await service.pending(), []);
  const repeated = await service.return(asset.id, borrowed.version, "admin");
  assert.deepEqual(repeated, returned);
  assert.deepEqual(await service.pending(), []);
});
