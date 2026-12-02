import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import type { DomainEvent } from "../../src/events/types.js";
import { NotificationRuleEngine } from "../../src/notifications/rule-engine.js";
import { PHONE_LOAN_DIRECT_CHANNEL, PHONE_LOAN_GROUP_CHANNEL, type PhoneLoanNotificationConfig } from "../../src/phone-loans/config.js";
import { createPhoneLoanModule } from "../../src/phone-loans/module.js";
import { phoneLoanNotificationRules } from "../../src/phone-loans/notification-rules.js";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import type { PhoneLoanEvent } from "../../src/phone-loans/types.js";

it("checks at Shanghai 17:00 on working dates and routes only the frozen borrower's devices", async t => {
  const directory = await mkdtemp(join(tmpdir(), "relayhub-phone-calendar-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calendarFile = join(directory, "calendar.json");
  await writeFile(calendarFile, JSON.stringify({ years: [2026], holidays: ["2026-12-07"], workdays: ["2026-12-06"] }));
  const config: PhoneLoanNotificationConfig = { enabled: true, calendarFile, link: "https://relay.test/management/#assets",
    direct: { appKey: "key", appSecret: "secret", robotCode: "robot" }, group: { accessToken: "token", secret: "secret" } };
  const engine = new NotificationRuleEngine(phoneLoanNotificationRules(config));
  const cases = [
    { now: "2026-12-04T08:59:59Z", expected: 0 },
    { now: "2026-12-05T09:00:00Z", expected: 0 },
    { now: "2026-12-06T09:00:00Z", expected: 3 },
    { now: "2026-12-07T09:00:00Z", expected: 0 },
    { now: "2026-12-08T09:00:00Z", expected: 3 },
  ];
  for (const { now, expected } of cases) {
    const clock = () => new Date(now);
    const repository = new InMemoryPhoneLoanRepository();
    const service = new PhoneLoanService(repository, clock);
    await service.create({ brand: "甲", model: "型号一", reminderFrequency: 1,
      initialLoan: { borrowerId: "user-one", dueDate: "2026-12-02" } }, "admin");
    await service.create({ brand: "乙", model: "型号二", reminderFrequency: 1,
      initialLoan: { borrowerId: "user-two", dueDate: "2026-12-02" } }, "admin");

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
    runtime.register(createPhoneLoanModule(service, { listPersonnel: async () => [] }, config, clock));
    try {
      await runtime.initialize();
      await Promise.race([tick, new Promise((_, reject) => {
        const timeout = setTimeout(() => reject(new Error("Phone loan scheduler did not complete startup tick")), 3000);
        timeout.unref();
      })]);
      assert.equal(observed.length, expected, now);
      if (!expected) continue;
      const tasks = observed.flatMap(event => engine.evaluate(event));
      const group = tasks.find(task => task.channel === PHONE_LOAN_GROUP_CHANNEL);
      assert.match(group!.message.markdown, /型号一[\s\S]*型号二/);
      const direct = tasks.filter(task => task.channel === PHONE_LOAN_DIRECT_CHANNEL);
      assert.deepEqual(direct.map(task => task.message.data?.userIds), [["user-one"], ["user-two"]]);
      assert.match(direct[0]!.message.markdown, /型号一/);
      assert.doesNotMatch(direct[0]!.message.markdown, /型号二/);
      assert.match(direct[1]!.message.markdown, /型号二/);
      assert.doesNotMatch(direct[1]!.message.markdown, /型号一/);
      assert.ok(tasks.every(task => task.message.actions?.[0]?.url === config.link));
    } finally {
      await runtime.dispose();
    }
  }
});
