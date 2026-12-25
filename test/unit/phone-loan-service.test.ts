import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { InMemoryPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { matchesOverdueFrequency, phoneLoanDate, PhoneLoanService } from "../../src/phone-loans/service.js";
import { InMemoryNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";
import type { OverdueFrequency } from "../../src/phone-loans/templates.js";
import type { AssetCategory, AssetRecord, CurrentLoan } from "../../src/phone-loans/types.js";

const admin = "admin";
const now = new Date("2026-11-30T16:02:00.000Z");
const weekday = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
};

function setup(options: { notifications?: boolean; group?: boolean; clock?: () => Date } = {}) {
  const repository = new InMemoryPhoneLoanRepository();
  const templates = new PhoneLoanTemplateService(new InMemoryNotificationTemplateRepository());
  const service = new PhoneLoanService(repository, templates, options.clock ?? (() => now), {
    notificationsEnabled: options.notifications ?? true,
    groupChannelAvailable: options.group ?? true,
  });
  return { repository, templates, service };
}

async function setFrequency(templates: PhoneLoanTemplateService, frequency: OverdueFrequency): Promise<void> {
  const page = await templates.page();
  const overdue = page.templates.find(template => template.key === "overdue")!;
  await templates.save("overdue", { title: overdue.title, body: overdue.body, frequency }, admin);
}

async function flush(service: PhoneLoanService): Promise<void> {
  for (const event of await service.pending()) await service.markDispatched(event.id);
}

let seedSequence = 0;

async function seed(repository: InMemoryPhoneLoanRepository,
  input: { category: AssetCategory; brand?: string; model?: string; name?: string; currentLoan?: CurrentLoan }): Promise<AssetRecord> {
  seedSequence += 1;
  const record: AssetRecord = {
    id: randomUUID(), systemAssetId: `AST-9${String(seedSequence).padStart(5, "0")}`,
    version: 1, createdAt: "2026-11-01T00:00:00.000Z", category: input.category,
    brand: input.brand, model: input.model, ...(input.name === undefined ? {} : { name: input.name }),
    currentLoan: input.currentLoan ?? null,
  };
  await repository.create(record, { kind: "create", actorId: admin, date: "2026-11-01" });
  return record;
}

test("all asset categories share the same optional fields and incremental system IDs", async () => {
  const { service } = setup();
  const empty = await service.create({}, admin);
  assert.equal(empty.category, "phone");
  assert.equal(empty.systemAssetId, "AST-000001");
  assert.ok(empty.createdAt);
  assert.equal(empty.userId, undefined);
  assert.equal(empty.overdueDays, undefined);
  for (const field of ["brand", "model", "imei", "osVersion"] as const) assert.equal(empty[field], undefined, `empty.${field}`);

  const details = { brand: "Apple", model: "iPhone", imei: "123", osVersion: "18.0" };
  let expectedId = 2;
  for (const category of ["phone", "tablet", "laptop", "accessory"] as const) {
    const asset = await service.create({ category, ...details }, admin);
    assert.equal(asset.category, category);
    for (const field of Object.keys(details) as (keyof typeof details)[]) assert.equal(asset[field], details[field], `${category}.${field}`);
    assert.equal(asset.systemAssetId, `AST-${String(expectedId).padStart(6, "0")}`);
    assert.equal("name" in asset, false);
    expectedId += 1;
  }

  await assert.rejects(service.create({ category: "unknown" as never }, admin), { code: "invalid" });
});

test("asset fields are optional for every category and can be cleared on edit", async () => {
  const { service } = setup();
  for (const category of ["phone", "tablet", "laptop", "accessory"] as const) {
    const asset = await service.create({ category }, admin);
    for (const field of ["brand", "model", "imei", "osVersion"] as const) {
      assert.equal(asset[field], undefined, `${category}.${field}`);
    }
  }

  const filled = await service.create({ category: "accessory", brand: "绿联", model: "数据线", imei: "123",
    osVersion: "18.0" }, admin);
  const cleared = await service.update(filled.id, { version: filled.version, brand: "", model: " ",
    imei: "", osVersion: "" }, admin);
  assert.equal(cleared.version, filled.version + 1);
  for (const field of ["brand", "model", "imei", "osVersion"] as const) assert.equal(cleared[field], undefined, `cleared.${field}`);
});

test("legacy accessory name records are read as model", async () => {
  const { service, repository } = setup();
  await seed(repository, { category: "accessory", brand: "绿联", name: "数据线" });
  const listed = await service.list();
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0]?.model, "数据线");
  assert.equal("name" in listed.items[0]!, false);
});

test("borrows with a single user and borrow type; external requires the due date and internal forbids it", async () => {
  const { service } = setup();
  const asset = await service.create({ brand: "Apple", model: "iPhone" }, admin);
  await assert.rejects(service.borrow(asset.id, { version: asset.version, borrowType: "external", userId: "u1" }, admin),
    { code: "invalid" });
  await assert.rejects(service.borrow(asset.id,
    { version: asset.version, borrowType: "internal", userId: "u1", dueDate: "2026-12-03" }, admin), { code: "invalid" });

  const internal = await service.borrow(asset.id, { version: asset.version, borrowType: "internal", userId: "u1" }, admin);
  assert.equal(internal.borrowType, "internal");
  assert.equal(internal.dueDate, undefined);
  assert.equal(internal.userId, "u1");
  assert.equal(internal.borrowedAt, "2026-12-01");
  const [event] = await service.pending();
  assert.equal(event?.kind, "internal-transfer");
  assert.deepEqual(event?.recipientIds, ["u1"]);
  assert.equal(event?.devices[0]?.borrowType, "internal");
  assert.equal(event?.devices[0]?.borrowedAt, "2026-12-01");
  assert.equal(event?.notification?.titleTemplate, "设备借出 · {{品牌}} {{型号}}");

  await flush(service);
  const returned = await service.return(asset.id, internal.version, admin);
  assert.equal(returned.borrowType, undefined);
  const external = await service.borrow(asset.id,
    { version: returned.version, borrowType: "external", userId: "u2", dueDate: "2026-12-05", note: "外借" }, admin);
  assert.equal(external.borrowType, "external");
  assert.equal(external.dueDate, "2026-12-05");
  assert.equal(external.note, "外借");
});

test("extends only external loans and keeps the original borrower details", async () => {
  const { service } = setup();
  const asset = await service.create({ brand: "Apple", model: "iPhone" }, admin);
  const borrowed = await service.borrow(asset.id,
    { version: asset.version, borrowType: "external", userId: "u1", dueDate: "2026-11-29", note: "联调" }, admin);
  await flush(service);

  const extended = await service.extend(asset.id, borrowed.version, "2026-12-05", admin);
  assert.equal(extended.version, borrowed.version + 1);
  assert.equal(extended.dueDate, "2026-12-05");
  assert.equal(extended.userId, "u1");
  assert.equal(extended.borrowType, "external");
  assert.equal(extended.note, "联调");
  assert.deepEqual(await service.pending(), []);

  await assert.rejects(service.extend(asset.id, extended.version, "2026-12-05", admin), { code: "invalid" });
  await assert.rejects(service.extend(asset.id, extended.version, "2026-12-04", admin), { code: "invalid" });
  const returned = await service.return(asset.id, extended.version, admin);
  await assert.rejects(service.extend(asset.id, returned.version, "2026-12-10", admin), { code: "invalid" });
});

test("concurrent borrows keep one loan; returns are idempotent and never enqueue a notice", async () => {
  const { service } = setup();
  const asset = await service.create({ brand: "Apple", model: "iPhone" }, admin);
  const attempts = await Promise.allSettled([
    service.borrow(asset.id, { version: asset.version, borrowType: "external", userId: "u1", dueDate: "2026-12-03" }, admin),
    service.borrow(asset.id, { version: asset.version, borrowType: "internal", userId: "u2" }, admin),
  ]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  const borrowed = (attempts.find(result => result.status === "fulfilled") as PromiseFulfilledResult<{ version: number }>).value;
  const [borrowEvent] = await service.pending();
  await service.markDispatched(borrowEvent!.id);

  const [first, retry] = await Promise.all([
    service.return(asset.id, borrowed.version, admin),
    service.return(asset.id, borrowed.version, admin),
  ]);
  assert.deepEqual(first, retry);
  assert.equal(first.userId, undefined);
  assert.deepEqual(await service.pending(), []);
  const again = await service.return(asset.id, borrowed.version, admin);
  assert.deepEqual(again, first);
});

test("lists by server pagination, five filters and creation time descending", async () => {
  let tick = Date.parse("2026-11-30T16:02:00Z");
  const clock = () => new Date(tick += 1_000);
  const { service } = setup({ clock });
  const created = [];
  for (let index = 0; index < 25; index += 1) {
    created.push(await service.create({ brand: index % 2 ? "Apple" : "华为", model: `M${index}` }, admin));
  }
  const first = await service.list({ page: 1 });
  assert.equal(first.total, 25);
  assert.equal(first.items.length, 20);
  assert.equal(first.pageSize, 20);
  assert.equal(first.items[0]?.systemAssetId, created.at(-1)?.systemAssetId);
  const second = await service.list({ page: 2 });
  assert.equal(second.items.length, 5);
  const fifty = await service.list({ page: 1, pageSize: 50 });
  assert.equal(fifty.pageSize, 50);
  assert.equal(fifty.items.length, 25);
  const hundred = await service.list({ page: 1, pageSize: 100 });
  assert.equal(hundred.pageSize, 100);
  assert.equal(hundred.items.length, 25);
  const beyond = await service.list({ page: 3, pageSize: 20 });
  assert.equal(beyond.items.length, 0);
  assert.equal(beyond.total, 25);
  await assert.rejects(service.list({ pageSize: 30 }), { code: "invalid" });
  assert.equal((await service.list({ keyword: "apple", pageSize: 50 })).total, 12);
  assert.equal((await service.list({ keyword: "apple" })).total, 12);
  assert.equal((await service.list({ category: "phone" })).total, 25);

  const borrowed = created[0]!;
  const loan = await service.borrow(borrowed.id,
    { version: borrowed.version, borrowType: "external", userId: "u1", dueDate: "2026-11-29" }, admin);
  const byStatus = await service.list({ status: "overdue" });
  assert.equal(byStatus.total, 1);
  assert.equal(byStatus.items[0]?.isOverdue, true);
  assert.equal(byStatus.items[0]?.overdueDays, 2);
  assert.equal((await service.list({ status: "available" })).total, 24);
  assert.equal((await service.list({ borrowType: "external" })).total, 1);
  assert.equal((await service.list({ userId: "u1" })).total, 1);
  assert.equal(loan.borrowType, "external");

  await service.return(borrowed.id, loan.version, admin);
  await flush(service);
  assert.equal((await service.list({ status: "available" })).total, 25);
});

test("filters accept repeated or comma values, AND across fields, and fuzzy user names before pagination", async () => {
  const { service, repository } = setup();
  const internal = await service.create({ brand: "Apple", model: "iPhone 15" }, admin);
  const internalLoan = await service.borrow(internal.id,
    { version: internal.version, borrowType: "internal", userId: "u1" }, admin);
  const external = await service.create({ brand: "Samsung", model: "Galaxy" }, admin);
  const externalLoan = await service.borrow(external.id,
    { version: external.version, borrowType: "external", userId: "u2", dueDate: "2026-11-29" }, admin);
  assert.ok(internalLoan && externalLoan);
  await seed(repository, { category: "tablet", brand: "Huawei", model: "MatePad" });
  await seed(repository, { category: "laptop", brand: "Lenovo", model: "ThinkPad" });
  await seed(repository, { category: "accessory", brand: "Anker", model: "数据线" });

  assert.equal((await service.list({ category: ["phone", "tablet"] })).total, 3);
  assert.equal((await service.list({ category: "phone,tablet" })).total, 3);
  assert.equal((await service.list({ category: ["tablet"] })).total, 1);

  assert.equal((await service.list({ status: ["available", "overdue"] })).total, 4);
  assert.equal((await service.list({ status: "available,overdue" })).total, 4);
  assert.equal((await service.list({ status: ["borrowed"] })).total, 2);
  assert.equal((await service.list({ status: ["overdue"] })).total, 1);

  assert.equal((await service.list({ borrowType: ["internal", "external"] })).total, 2);
  assert.equal((await service.list({ borrowType: "internal,external" })).total, 2);
  assert.equal((await service.list({ borrowType: ["external"] })).total, 1);

  assert.equal((await service.list({ userId: ["u1", "u2"] })).total, 2);
  assert.equal((await service.list({ userId: "u1,u2" })).total, 2);
  assert.equal((await service.list({ category: ["phone"], status: ["borrowed"], borrowType: ["internal"],
    userId: ["u1"] })).total, 1);

  const names = new Map([["u1", "张三"], ["u2", "李四"]]);
  assert.equal((await service.list({ keyword: "张" }, names)).total, 1);
  assert.equal((await service.list({ keyword: "张" }, names)).items[0]?.userName, "张三");
  assert.equal((await service.list({ keyword: "samsung" }, names)).total, 1);
  assert.equal((await service.list({ keyword: "phon" }, names)).total, 1);
  assert.equal((await service.list({ keyword: "数据" }, names)).total, 1);

  for (let index = 0; index < 25; index += 1) {
    await seed(repository, { category: "tablet", brand: "Huawei", model: `MatePad ${index}` });
  }
  const firstPage = await service.list({ category: ["phone", "tablet"], page: 1 });
  assert.equal(firstPage.total, 28);
  assert.equal(firstPage.items.length, 20);
  assert.equal((await service.list({ category: ["phone", "tablet"], page: 2 })).items.length, 8);
  assert.equal((await service.list({ category: ["phone", "tablet"], pageSize: 50 })).items.length, 28);
  assert.equal((await service.list({ category: ["phone", "tablet"], pageSize: 100 })).items.length, 28);
  assert.equal((await service.list({ category: ["phone", "tablet"], page: 2, pageSize: 50 })).items.length, 0);
  await assert.rejects(service.list({ pageSize: 10 }), { code: "invalid" });
});

test("overdue frequencies follow workdays, the due date + 1 start, and the biweekly Monday anchor", () => {
  assert.equal(phoneLoanDate(now), "2026-12-01");
  assert.equal(matchesOverdueFrequency("2026-11-29", "2026-12-02", { mode: "every_n", n: 3 }, weekday), true);
  assert.equal(matchesOverdueFrequency("2026-11-29", "2026-12-01", { mode: "every_n", n: 3 }, weekday), false);
  assert.equal(matchesOverdueFrequency("2026-11-29", "2026-11-29", { mode: "every_n", n: 3 }, weekday), false);

  assert.equal(matchesOverdueFrequency("2026-11-28", "2026-11-30", { mode: "once", n: 3 }, weekday), true);
  assert.equal(matchesOverdueFrequency("2026-11-28", "2026-12-01", { mode: "once", n: 3 }, weekday), false);
  assert.equal(matchesOverdueFrequency("2026-11-25", "2026-11-26", { mode: "once", n: 3 }, weekday), true);

  assert.equal(matchesOverdueFrequency("2026-11-25", "2026-11-26", { mode: "biweekly", n: 3 }, weekday), true);
  assert.equal(matchesOverdueFrequency("2026-11-25", "2026-11-30", { mode: "biweekly", n: 3 }, weekday), true);
  assert.equal(matchesOverdueFrequency("2026-11-25", "2026-12-07", { mode: "biweekly", n: 3 }, weekday), false);
  assert.equal(matchesOverdueFrequency("2026-11-25", "2026-12-14", { mode: "biweekly", n: 3 }, weekday), true);
  // 周五到期、超期第 1 天是周六：首次顺延到周一，锚点同为该周一，此后隔两周。
  assert.equal(matchesOverdueFrequency("2026-11-27", "2026-11-30", { mode: "biweekly", n: 3 }, weekday), true);
  assert.equal(matchesOverdueFrequency("2026-11-27", "2026-12-07", { mode: "biweekly", n: 3 }, weekday), false);
  assert.equal(matchesOverdueFrequency("2026-11-27", "2026-12-14", { mode: "biweekly", n: 3 }, weekday), true);
  assert.equal(matchesOverdueFrequency("2026-11-25", "2026-11-25", { mode: "off", n: 3 }, weekday), false);
});

test("overdue scans send one group summary with every overdue user and skip when no group channel", async () => {
  const { service, templates } = setup();
  await setFrequency(templates, { mode: "every_n", n: 1 });
  const one = await service.create({ brand: "甲", model: "型号一" }, admin);
  const two = await service.create({ brand: "乙", model: "型号二" }, admin);
  await service.borrow(one.id, { version: one.version, borrowType: "external", userId: "u1", dueDate: "2026-11-29" }, admin);
  await service.borrow(two.id, { version: two.version, borrowType: "external", userId: "u2", dueDate: "2026-11-29" }, admin);
  await flush(service);

  assert.equal(await service.scheduleReminders("2026-12-01", weekday), 1);
  const events = await service.pending();
  assert.equal(events.length, 1);
  const group = events[0]!;
  assert.equal(group.kind, "overdue-group");
  assert.deepEqual(group.recipientIds, ["u1", "u2"]);
  assert.deepEqual(group.devices.map(device => device.model), ["型号一", "型号二"]);
  assert.equal(group.notification?.titleTemplate, "超期提醒 · {{提醒日期}}");

  const quiet = setup({ group: false });
  await setFrequency(quiet.templates, { mode: "every_n", n: 1 });
  const only = await quiet.service.create({ brand: "甲", model: "型号一" }, admin);
  await quiet.service.borrow(only.id,
    { version: only.version, borrowType: "external", userId: "u1", dueDate: "2026-11-29" }, admin);
  await flush(quiet.service);
  assert.equal(await quiet.service.scheduleReminders("2026-12-01", weekday), 0);
  assert.deepEqual(await quiet.service.pending(), []);
});

test("overdue scans are frozen per date, closed frequency sends nothing, and repeat scans reuse the saved result", async () => {
  const { service, templates } = setup();
  await setFrequency(templates, { mode: "every_n", n: 2 });
  const asset = await service.create({ brand: "甲", model: "型号一" }, admin);
  await service.borrow(asset.id, { version: asset.version, borrowType: "external", userId: "u1", dueDate: "2026-11-29" }, admin);
  await flush(service);
  assert.equal(await service.scheduleReminders("2026-11-30", weekday), 0);
  assert.equal(await service.scheduleReminders("2026-12-01", weekday), 1);
  assert.equal(await service.scheduleReminders("2026-12-01", weekday), 1);
  assert.equal((await service.pending()).length, 1);

  await setFrequency(templates, { mode: "off", n: 2 });
  assert.equal(await service.scheduleReminders("2026-12-02", weekday), 0);
  await assert.rejects(service.scheduleReminders("2026-02-29", weekday), { code: "invalid" });
});
