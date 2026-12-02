import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PostgresPhoneLoanRepository } from "../../src/phone-loans/repository.js";
import { PhoneLoanService } from "../../src/phone-loans/service.js";
import { PHONE_LOANS_MIGRATION, PostgresDatabase } from "../../src/storage/database.js";

const databaseUrl = process.env.RELAYHUB_TEST_PHONE_LOAN_DATABASE_URL;

test("keeps the deployed phone loan schema aligned with migration 16", async () => {
  const sql = (await readFile("deploy/sql/phone-loans.sql", "utf8")).replace(/\r\n/g, "\n");
  assert.equal(PHONE_LOANS_MIGRATION.version, 16);
  assert.equal(sql.trim(), `BEGIN;\n\n${PHONE_LOANS_MIGRATION.sql.trim()}\n\nCOMMIT;`);
});

test("transactions preserve loan state, audit, and reminders across PostgreSQL connections",
  { skip: !databaseUrl, timeout: 30_000 }, async () => {
    const schema = `phone_loan_verify_${randomUUID().replaceAll("-", "")}`;
    const root = new PostgresDatabase(databaseUrl!);
    const scoped = new URL(databaseUrl!);
    scoped.searchParams.set("options", `-c search_path=${schema}`);
    const database = new PostgresDatabase(scoped.href);
    const otherDatabase = new PostgresDatabase(scoped.href);
    const clock = () => new Date("2026-12-01T09:00:00Z");
    const service = new PhoneLoanService(new PostgresPhoneLoanRepository(database), clock);
    const other = new PhoneLoanService(new PostgresPhoneLoanRepository(otherDatabase), clock);
    try {
      await root.query(`CREATE SCHEMA "${schema}"`);
      const migration = await readFile("deploy/sql/phone-loans.sql", "utf8");
      await database.query(migration);
      await otherDatabase.query(migration);

      const device = { brand: "Apple", model: "iPhone", imei: "000123456789012",
        purpose: "兼容性测试", osVersion: "18.0", reminderFrequency: 2 };
      const asset = await service.create(device, "admin");
      const borrow = { version: asset.version, borrowerId: "u1", userId: "u1", dueDate: "2026-11-29", note: "外借测试设备" };
      const borrowAttempts = await Promise.allSettled([
        service.borrow(asset.id, borrow, "admin"),
        other.borrow(asset.id, borrow, "operator"),
      ]);
      assert.equal(borrowAttempts.filter(result => result.status === "fulfilled").length, 1);
      const [borrowed] = await other.list();
      assert.equal(borrowed?.imei, device.imei);
      assert.equal(borrowed?.overdueDays, 2);
      assert.equal((await other.pending()).length, 1);

      assert.deepEqual(await Promise.all([
        service.scheduleReminders("2026-12-01"),
        other.scheduleReminders("2026-12-01"),
      ]), [2, 2]);
      const sendable = await other.pending();
      assert.equal(sendable.length, 3);
      assert.equal(sendable.find(event => event.kind === "overdue-personal")?.recipientIds[0], "u1");

      const edited = await service.update(asset.id, { ...device, version: borrowed!.version, reminderFrequency: 3 }, "operator");
      assert.deepEqual(edited, { ...borrowed, version: borrowed!.version + 1, reminderFrequency: 3 });
      assert.deepEqual((await other.list())[0], edited);
      assert.deepEqual(await other.pending(), sendable);
      assert.equal(await other.scheduleReminders("2026-12-01"), 2);
      await assert.rejects(other.return(asset.id, borrowed!.version, "operator"), { code: "conflict" });

      const [returned, repeated] = await Promise.all([
        service.return(asset.id, edited.version, "admin"),
        other.return(asset.id, edited.version, "operator"),
      ]);
      assert.deepEqual(returned, repeated);
      assert.equal(returned.status, "available");
      const afterReturn = await other.pending();
      const returns = afterReturn.filter(event => event.kind === "return");
      assert.equal(returns.length, 1);
      assert.deepEqual(returns[0]?.recipientIds, ["u1"]);

      const audited = await database.query<{ kind: string; actor_id: string; action_date: string }>(
        "SELECT kind, actor_id, action_date::text AS action_date FROM phone_loan_actions WHERE asset_id=$1 ORDER BY version", [asset.id]);
      assert.deepEqual(audited.rows.map(row => row.kind), ["create", "borrow", "edit", "return"]);
      assert.equal(audited.rows[2]?.actor_id, "operator");
      assert.ok(audited.rows.every(row => ["admin", "operator"].includes(row.actor_id) && row.action_date === "2026-12-01"));

      await service.markDispatched(returns[0]!.id);
      assert.equal((await other.pending()).some(event => event.kind === "return"), false);
      await other.create({ ...device, initialLoan: { borrowerId: "u2", dueDate: "2026-11-29" } }, "admin");
      assert.equal(await service.scheduleReminders("2026-12-01"), 2);
      assert.deepEqual(await service.pending(), sendable);

      const quiet = new PhoneLoanService(new PostgresPhoneLoanRepository(database), clock, false);
      const quietAsset = await quiet.create(device, "admin");
      const quietBorrow = await quiet.borrow(quietAsset.id, { version: quietAsset.version, userId: "u1" }, "admin");
      const quietReturn = await quiet.return(quietAsset.id, quietBorrow.version, "admin");
      assert.equal(quietReturn.status, "available");
      assert.deepEqual(await service.pending(), sendable);

      const rollback = await service.create(device, "admin");
      await database.query("INSERT INTO phone_loan_outbox (id, event) VALUES ($1, $2)",
        [`phone-loan-${rollback.id}-2`, { id: "forced-duplicate" }]);
      await assert.rejects(service.borrow(rollback.id, { version: rollback.version, userId: "u1" }, "admin"), { code: "23505" });
      assert.deepEqual((await other.list()).find(record => record.id === rollback.id),
        { ...device, id: rollback.id, version: 1, status: "available" });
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
