import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { PostgresPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { PostgresNotificationTemplateRepository } from "../../src/phone-loans/template-repository.js";
import { PhoneLoanTemplateService } from "../../src/phone-loans/template-service.js";
import { PostgresDatabase } from "../../src/storage/database.js";

const databaseUrl = process.env.TEST_PHONE_LOAN_DATABASE_URL;

test("keeps the phone loan migration in deploy/sql as an idempotent script", async () => {
  const sql = (await readFile("deploy/sql/phone-loans.sql", "utf8")).replace(/\r\n/g, "\n").trim();
  assert.match(sql, /^BEGIN;/);
  assert.match(sql, /COMMIT;$/);
  for (const statement of [
    "CREATE TABLE IF NOT EXISTS phone_loan_assets",
    "CREATE TABLE IF NOT EXISTS asset_notification_templates",
    "CREATE SEQUENCE IF NOT EXISTS phone_loan_asset_id_seq",
    "ALTER TABLE phone_loan_actions ADD COLUMN IF NOT EXISTS snapshot jsonb",
  ]) assert.ok(sql.includes(statement), statement);
  assert.doesNotMatch(sql, /DROP\s+(TABLE|SEQUENCE|INDEX)/i);
});

const postgres = { skip: !databaseUrl, timeout: 30_000 };

// 跟随 remote-deploy.sh 的资产迁移顺序，覆盖全新安装和历史数据升级。
async function migrate(database: PostgresDatabase) {
  for (const name of [
    "phone-loans", "phone-loans-unified-fields", "device-assets", "device-asset-serials-fk",
    "device-asset-imeis", "phone-loan-asset-indexes", "device-asset-clients", "device-asset-client-realnames",
  ]) {
    await database.query(await readFile(`deploy/sql/${name}.sql`, "utf8"));
  }
}

async function setup(t: TestContext) {
  const schema = `phone_loan_verify_${randomUUID().replaceAll("-", "")}`;
  const root = new PostgresDatabase(databaseUrl!);
  const scoped = new URL(databaseUrl!);
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  const database = new PostgresDatabase(scoped.href);
  const otherDatabase = new PostgresDatabase(scoped.href);
  t.after(async () => {
    try {
      await Promise.all([database.close(), otherDatabase.close()]);
      await root.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await root.close();
    }
  });
  await root.query(`CREATE SCHEMA "${schema}"`);
  await migrate(database);
  const clock = () => new Date("2026-12-01T09:00:00Z");
  const templates = new PhoneLoanTemplateService(new PostgresNotificationTemplateRepository(database), clock);
  const createService = (db: PostgresDatabase) => new PhoneLoanService(
    new PostgresPhoneLoanRepository(db), templates, clock, { notificationsEnabled: true, groupChannelAvailable: true });
  return { database, otherDatabase, templates, service: createService(database), other: createService(otherDatabase) };
}

test("transactions preserve loan state, audit, templates and reminders across PostgreSQL connections",
  postgres, async t => {
    const { database, otherDatabase, templates, service, other } = await setup(t);
    const page = await templates.page();
    const overdue = page.templates.find(template => template.key === "overdue")!;
    const saved = await templates.save("overdue",
      { title: overdue.title, body: overdue.body, frequency: { mode: "every_n", n: 1 } }, "admin");
    assert.deepEqual(saved.frequency, { mode: "every_n", n: 1 });
    const loaded = await templates.page();
    assert.equal(loaded.templates.find(template => template.key === "overdue")?.updatedAt !== undefined, true);

    const device = { brand: "Apple", model: "iPhone", imei: "000123456789012",
      osVersion: "18.0" };
    const asset = await service.create(device, "admin");
    assert.equal(asset.systemAssetId, "AST-000001");
    const borrow = { version: asset.version, borrowType: "external" as const, userId: "u1",
      dueDate: "2026-11-29", note: "外借测试设备" };
    const borrowAttempts = await Promise.allSettled([
      service.borrow(asset.id, borrow, "admin"),
      other.borrow(asset.id, borrow, "operator"),
    ]);
    assert.equal(borrowAttempts.filter(result => result.status === "fulfilled").length, 1);
    const listed = await other.list();
    assert.equal(listed.items[0]?.imei, device.imei);
    assert.equal(listed.items[0]?.overdueDays, 2);
    assert.equal(listed.items[0]?.isOverdue, true);
    assert.equal((await other.pending()).length, 1);

    assert.deepEqual(await Promise.all([
      service.scheduleReminders("2026-12-01"),
      other.scheduleReminders("2026-12-01"),
    ]), [1, 1]);
    const sendable = await other.pending();
    assert.equal(sendable.length, 2);
    const overdueGroup = sendable.find(event => event.kind === "overdue-group");
    assert.deepEqual(overdueGroup?.recipientIds, ["u1"]);
    assert.deepEqual(overdueGroup?.devices.map(item => item.id), [asset.id]);

    const borrowed = (borrowAttempts.find(result => result.status === "fulfilled") as PromiseFulfilledResult<{
      version: number;
    }>).value;
    const edited = await service.update(asset.id, { ...device, brand: "Apple Inc.", version: borrowed.version }, "operator");
    assert.equal(edited.overdueDays, 2);
    assert.equal(edited.userId, "u1");
    assert.deepEqual((await other.list()).items, [edited]);
    assert.deepEqual(await other.pending(), sendable);
    assert.equal(await other.scheduleReminders("2026-12-01"), 1);
    await assert.rejects(other.return(asset.id, borrowed.version, "operator"), { code: "conflict" });

    const [returned, repeated] = await Promise.all([
      service.return(asset.id, edited.version, "admin"),
      other.return(asset.id, edited.version, "operator"),
    ]);
    assert.deepEqual(returned, repeated);
    assert.equal(returned.userId, undefined);
    assert.equal((await other.pending()).length, sendable.length);

    const audited = await database.query<{ kind: string; actor_id: string; action_date: string; snapshot: unknown }>(
      `SELECT kind, actor_id, action_date::text AS action_date, snapshot
       FROM phone_loan_actions WHERE asset_id=$1 ORDER BY version`, [asset.id]);
    assert.deepEqual(audited.rows.map(row => row.kind), ["create", "borrow", "edit", "return"]);
    assert.equal(audited.rows[2]?.actor_id, "operator");
    assert.ok(audited.rows[2]?.snapshot);
    assert.ok(audited.rows.every(row => ["admin", "operator"].includes(row.actor_id) && row.action_date === "2026-12-01"));

    const rollback = await service.create({ model: "rollback" }, "admin");
    await database.query("INSERT INTO phone_loan_outbox (id, event) VALUES ($1, $2)",
      [`phone-loan-${rollback.id}-2`, { id: "forced-duplicate" }]);
    await assert.rejects(service.borrow(rollback.id,
      { version: rollback.version, borrowType: "external", userId: "u1", dueDate: "2026-12-03" }, "admin"));
    const rollbackRecord = (await other.list()).items.find(item => item.id === rollback.id)!;
    assert.equal(rollbackRecord.userId, undefined);
    const rollbackActions = await otherDatabase.query<{ kind: string }>(
      "SELECT kind FROM phone_loan_actions WHERE asset_id=$1 ORDER BY version", [rollback.id]);
    assert.deepEqual(rollbackActions.rows, [{ kind: "create" }]);
  },
);

test("migrations backfill multiple IMEIs and preserve legacy loans across repeated runs", postgres, async t => {
  const { database, service, otherDatabase } = await setup(t);
  const first = "001234567890123";
  const second = "991234567890123";
  const legacy = { id: randomUUID(), version: 1, status: "borrowed", borrowerId: "u9", userId: "u8",
    dueDate: "2026-11-20", purpose: "旧内测用途", model: "Legacy", imei: `${first}, ${second}` };
  await database.query("INSERT INTO phone_loan_assets (id, version, record) VALUES ($1, $2, $3)",
    [legacy.id, legacy.version, legacy]);
  await migrate(database);
  const asset = await service.findByImei(first);
  assert.equal(asset?.id, legacy.id);
  await migrate(otherDatabase);
  assert.deepEqual(await service.findByImei(first), asset);
  assert.deepEqual(await service.findByImei(second), asset);
  const legacyView = (await service.list({ userId: "u9" })).items[0]!;
  assert.equal(legacyView.borrowType, "external");
  assert.equal("internalUse" in legacyView, false);
  assert.equal("purpose" in legacyView, false);
});

test("editing or borrowing another device cannot take over an existing IMEI", postgres, async t => {
  const { database, service, other } = await setup(t);
  const taken = "100000000000001";
  const original = "100000000000002";
  const replacement = "100000000000003";
  const owner = await service.create({ imei: taken }, "admin");
  const second = await service.create({ imei: original }, "admin");
  await assert.rejects(service.update(second.id, { version: second.version, imei: taken }, "admin"),
    { code: "conflict" });
  assert.deepEqual(await other.findByImei(original), second);
  assert.deepEqual(await other.findByImei(taken), owner);
  const changed = await service.update(second.id, { version: second.version, imei: replacement }, "admin");
  assert.equal(await other.findByImei(original), undefined);
  assert.deepEqual(await other.findByImei(replacement), changed);

  // 历史台账可包含与已有映射重号的设备，正常借还不能改变查号结果。
  const legacy = { id: randomUUID(), version: 1, imei: taken };
  await database.query("INSERT INTO phone_loan_assets (id, version, record) VALUES ($1, $2, $3)",
    [legacy.id, legacy.version, legacy]);
  const loan = await service.borrow(legacy.id, { version: legacy.version, userId: "u1", borrowType: "internal" }, "admin");
  assert.deepEqual(await other.findByImei(taken), owner);
  await service.return(legacy.id, loan.version, "admin");
  assert.deepEqual(await other.findByImei(taken), owner);
});

test("ledger filters and batch deletion preserve reminders for the same user's remaining device", postgres, async t => {
  const { database, templates, service, other } = await setup(t);
  const template = await templates.current("overdue");
  await templates.save("overdue", { title: template.title, body: template.body, frequency: { mode: "every_n", n: 1 } }, "admin");
  const imei = "200000000000001";
  const phone = await service.create({ imei }, "admin");
  const idle = await service.create({ category: "laptop" }, "admin");
  const kept = await service.create({ category: "tablet" }, "admin");
  await database.query("INSERT INTO device_asset_serials (serial, asset_id) VALUES ($1, $2)", ["serial-1", phone.id]);
  for (const device of [phone, kept]) {
    await service.borrow(device.id, { version: device.version, borrowType: "external", userId: "u1",
      dueDate: "2026-11-30" }, "admin");
  }
  const phones = await other.list({ category: ["phone"], pageSize: 100 });
  assert.deepEqual(phones.items.map(item => item.id), [phone.id]);
  assert.equal((await other.list({ pageSize: 100 })).total, 3);
  const beyond = await other.list({ category: "phone", page: 2, pageSize: 20 });
  assert.equal(beyond.total, 1);
  assert.deepEqual(beyond.items, []);
  assert.equal((await other.list({ borrowType: "internal" })).total, 0);
  const overdue = await other.list({ status: "overdue" });
  assert.deepEqual(new Set(overdue.items.map(item => item.id)), new Set([phone.id, kept.id]));
  assert.equal(await service.scheduleReminders("2026-12-01"), 1);

  assert.deepEqual(new Set(await service.remove([phone.id, idle.id])), new Set([phone.id, idle.id]));
  assert.deepEqual((await other.list()).items.map(item => item.id), [kept.id]);
  assert.equal(await other.findByImei(imei), undefined);
  assert.equal((await database.query("SELECT serial FROM device_asset_serials")).rowCount, 0);
  const pending = await other.pending();
  assert.deepEqual(pending.map(event => event.kind).sort(), ["external-borrow", "overdue-group"]);
  for (const event of pending) {
    assert.deepEqual(event.devices.map(item => item.id), [kept.id]);
    assert.deepEqual(event.recipientIds, ["u1"]);
  }
});
