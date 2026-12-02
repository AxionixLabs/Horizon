import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { isPhoneLoanDate, PhoneLoanError, phoneLoanDate, PhoneLoanService } from "../../src/phone-loans/service.js";

const admin = "admin";
const now = new Date("2026-11-30T16:02:00.000Z");
const device = { brand: "Apple", model: "iPhone", imei: "000123456789012" };

function setup() {
  return new PhoneLoanService(new InMemoryPhoneLoanRepository(), () => now);
}

test("concurrent borrows keep one loan and one frozen notice, and concurrent returns deduplicate", async () => {
  const service = setup();
  const created = await service.create(device, admin);
  assert.equal(created.imei, device.imei);
  assert.equal(created.status, "available");
  await assert.rejects(service.return(created.id, created.version, admin), { code: "conflict" });
  const attempts = await Promise.allSettled([
    service.borrow(created.id, { version: created.version, borrowerId: "u1", userId: "u1", dueDate: "2026-12-03", note: "外借" }, admin),
    service.borrow(created.id, { version: created.version, userId: "u2" }, admin),
  ]);
  const fulfilled = attempts.filter(result => result.status === "fulfilled");
  assert.equal(fulfilled.length, 1);
  assert.equal(attempts[1]?.status, "rejected");
  const borrowed = fulfilled[0]!.value;
  const [borrowEvent] = await service.pending();
  assert.equal(borrowEvent?.kind, "external-borrow");
  assert.equal(borrowEvent.date, "2026-12-01");
  assert.deepEqual(borrowEvent.recipientIds, ["u1"]);

  await service.markDispatched(borrowEvent.id);
  const [returned, retry] = await Promise.all([
    service.return(created.id, borrowed.version, admin),
    service.return(created.id, borrowed.version, admin),
  ]);
  assert.deepEqual(returned, retry);
  assert.equal(returned.status, "available");
  for (const field of ["userId", "borrowerId", "dueDate", "note"] as const) assert.equal(returned[field], undefined);
  const events = await service.pending();
  assert.equal(events.length, 1);
  assert.equal(events[0]?.kind, "return");
  assert.deepEqual(events[0]?.recipientIds, ["u1"]);
  assert.equal(events[0]?.devices[0]?.dueDate, "2026-12-03");

  await service.borrow(created.id, { version: returned.version, userId: "u2" }, admin);
  await assert.rejects(service.return(created.id, borrowed.version, admin), { code: "conflict" });
  assert.equal((await service.pending()).at(-1)?.kind, "internal-transfer");
  assert.deepEqual((await service.pending()).at(-1)?.recipientIds, ["u2"]);
});

test("reminders respect the Shanghai date, recurrence, grouping and the first snapshot of the day", async () => {
  const service = setup();
  assert.equal(phoneLoanDate(now), "2026-12-01");
  assert.equal(phoneLoanDate(new Date("2026-11-30T15:59:59.999Z")), "2026-11-30");
  assert.equal(isPhoneLoanDate("2024-02-29"), true);
  assert.equal(isPhoneLoanDate("2026-02-29"), false);
  const loan = (borrowerId: string, dueDate = "2026-11-29") => ({ borrowerId, dueDate });
  const records = await Promise.all([
    service.create({ ...device, reminderFrequency: 2, initialLoan: loan("u1") }, admin),
    service.create({ ...device, reminderFrequency: 1, initialLoan: loan("u1") }, admin),
    service.create({ ...device, reminderFrequency: 1, initialLoan: loan("u2") }, admin),
    service.create({ ...device, reminderFrequency: 1, initialLoan: loan("u3", "2026-12-01") }, admin),
    service.create({ ...device, reminderFrequency: 0, initialLoan: loan("u4") }, admin),
    service.create({ ...device, initialLoan: loan("u5") }, admin),
    service.create({ ...device, reminderFrequency: 1, initialLoan: { userId: "u6" } }, admin),
  ]);
  assert.equal(records[3]?.overdueDays, 0);
  assert.equal(records[6]?.overdueDays, undefined);
  assert.deepEqual(await service.pending(), []);
  assert.equal(await service.scheduleReminders("2026-11-29"), 0);
  assert.deepEqual(await Promise.all([service.scheduleReminders("2026-12-01"), service.scheduleReminders("2026-12-01")]), [3, 3]);
  const events = await service.pending();
  const byFirstRecipient = new Map(events.map(event => [event.recipientIds[0], event.devices.map(item => item.id)]));
  assert.deepEqual(byFirstRecipient.get(undefined), records.slice(0, 3).map(item => item.id));
  assert.deepEqual(byFirstRecipient.get("u1"), records.slice(0, 2).map(item => item.id));
  assert.deepEqual(byFirstRecipient.get("u2"), [records[2]?.id]);

  const returnedLater = records[0]!;
  await service.return(returnedLater.id, returnedLater.version, admin);
  await service.create({ ...device, reminderFrequency: 1, initialLoan: loan("late", "2026-11-10") }, admin);
  await service.markDispatched(events[0]!.id);
  assert.equal(await service.scheduleReminders("2026-12-01"), 3);
  assert.equal(await service.scheduleReminders("2026-11-29"), 0);
  const previous = (await service.pending()).filter(event => event.date === "2026-12-01" && event.kind === "overdue-personal");
  assert.deepEqual(previous, events.slice(1));
  assert.equal((await service.pending()).some(event => event.id === events[0]!.id), false);
  assert.equal(await service.scheduleReminders("2026-12-02"), 5);
});

test("borrowing validates incomplete loan and internal transfer fields", async () => {
  const service = setup();
  const asset = await service.create(device, admin);
  for (const input of [
    { version: 0, userId: "u1" }, { version: asset.version }, { version: asset.version, borrowerId: "u1" },
    { version: asset.version, userId: "u1", dueDate: "2026-12-03" },
    { version: asset.version, borrowerId: "u1", dueDate: "2026-11-31" },
  ]) {
    await assert.rejects(service.borrow(asset.id, input, admin), { code: "invalid" });
  }
  await assert.rejects(service.create({ ...device, reminderFrequency: -1 }, admin), { code: "invalid" });
  await assert.rejects(service.borrow("unknown", { version: 1, userId: "u1" }, admin), { code: "not_found" });
  assert.throws(() => service.scheduleReminders("2026-02-29"), PhoneLoanError);
  assert.deepEqual(await service.pending(), []);
});
