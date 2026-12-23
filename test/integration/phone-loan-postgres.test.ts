import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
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

test("transactions preserve loan state, audit, templates and reminders across PostgreSQL connections",
  { skip: !databaseUrl, timeout: 30_000 }, async () => {
    const schema = `phone_loan_verify_${randomUUID().replaceAll("-", "")}`;
    const root = new PostgresDatabase(databaseUrl!);
    const scoped = new URL(databaseUrl!);
    scoped.searchParams.set("options", `-c search_path=${schema}`);
    const database = new PostgresDatabase(scoped.href);
    const otherDatabase = new PostgresDatabase(scoped.href);
    const clock = () => new Date("2026-12-01T09:00:00Z");
    const templates = new PhoneLoanTemplateService(new PostgresNotificationTemplateRepository(database), clock);
    const service = new PhoneLoanService(new PostgresPhoneLoanRepository(database), templates, clock,
      { notificationsEnabled: true, groupChannelAvailable: true });
    const other = new PhoneLoanService(new PostgresPhoneLoanRepository(otherDatabase), templates, clock,
      { notificationsEnabled: true, groupChannelAvailable: true });
    try {
      await root.query(`CREATE SCHEMA "${schema}"`);
      const migration = await readFile("deploy/sql/phone-loans.sql", "utf8");
      await database.query(migration);
      // 迁移脚本必须可重复执行：再跑一次不能报错或改变已有数据。
      await database.query(migration);
      await otherDatabase.query(migration);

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
      assert.deepEqual(await other.list({ page: 1 }), await other.list({ page: 1 }));
      assert.equal((await other.list()).items[0]?.brand, "Apple Inc.");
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

      const legacy = await service.create({ brand: "旧机", model: "Legacy" }, "admin");
      await database.query("INSERT INTO phone_loan_assets (id, version, record) VALUES ($1, $2, $3)",
        [legacy.id, 1, { id: legacy.id, version: 1, status: "borrowed", borrowerId: "u9", userId: "u8",
          dueDate: "2026-11-20", purpose: "旧内测用途", brand: "旧机", model: "Legacy" }]);
      const legacyView = (await service.list({ userId: "u9" })).items[0]!;
      assert.equal(legacyView.borrowType, "external");
      assert.equal("internalUse" in legacyView, false);
      assert.equal("purpose" in legacyView, false);

      const rollback = await service.create(device, "admin");
      await database.query("INSERT INTO phone_loan_outbox (id, event) VALUES ($1, $2)",
        [`phone-loan-${rollback.id}-2`, { id: "forced-duplicate" }]);
      await assert.rejects(service.borrow(rollback.id,
        { version: rollback.version, borrowType: "external", userId: "u1", dueDate: "2026-12-03" }, "admin"));
      const rollbackRecord = (await other.list()).items.find(item => item.id === rollback.id)!;
      assert.equal(rollbackRecord.userId, undefined);
      const rollbackActions = await otherDatabase.query<{ kind: string }>(
        "SELECT kind FROM phone_loan_actions WHERE asset_id=$1 ORDER BY version", [rollback.id]);
      assert.deepEqual(rollbackActions.rows, [{ kind: "create" }]);
    } finally {
      await Promise.all([database.close(), otherDatabase.close()]);
      await root.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await root.close();
    }
  },
);
