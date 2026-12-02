import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { PostgresDatabase } from "../../src/storage/database.js";
import { PostgresOvertimeRepository } from "../../src/overtime/repository.js";
import { OvertimeService } from "../../src/overtime/service.js";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import { overtimeInput } from "../helpers/overtime-fixture.js";

const url = process.env.RELAYHUB_TEST_POSTGRES_URL;
it("persists overtime across restart, serializes overlap validation and rolls back failed writes", { skip: !url }, async () => {
  const control = new PostgresDatabase(url!), schema = `overtime_test_${randomUUID().replaceAll("-", "")}`;
  const scoped = new URL(url!); scoped.searchParams.set("options", `-c search_path=${schema}`);
  const database = new PostgresDatabase(scoped.toString());
  const user: ApiPrincipal = { kind: "user", id: "overtime-test-owner", displayName: "测试人员", roles: ["member"], groups: [], permissions: ["overtime:read"] };
  try {
    await control.query(`CREATE SCHEMA ${schema}`);
    const sql = await readFile("deploy/sql/overtime.sql", "utf8");
    await database.query(sql); await database.query(sql);
    const service = new OvertimeService(new PostgresOvertimeRepository(database));
    const concurrent = await Promise.allSettled([service.save(user, randomUUID(), overtimeInput()), service.save(user, randomUUID(), overtimeInput())]);
    assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
    const record = (await service.list(user, 2026)).records[0]!;
    const fresh = new OvertimeService(new PostgresOvertimeRepository(database));
    assert.deepEqual((await fresh.list(user, 2026)).records, [record]);
    await database.query("ALTER TABLE overtime_records ADD CONSTRAINT fail_write CHECK (false) NOT VALID");
    await assert.rejects(fresh.save(user, record.id, overtimeInput({ revision: 1, content: "应回滚" })));
    assert.deepEqual((await fresh.list(user, 2026)).records, [record]);
    await database.query("ALTER TABLE overtime_records DROP CONSTRAINT fail_write");
    const writes = await Promise.allSettled([fresh.save(user, record.id, overtimeInput({ revision: 1, content: "变更一" })), fresh.save(user, record.id, overtimeInput({ revision: 1, content: "变更二" }))]);
    assert.equal(writes.filter(result => result.status === "fulfilled").length, 1);
    const root: ApiPrincipal = { ...user, id: "overtime-test-super-admin", roles: ["super_admin"] };
    await assert.rejects(fresh.remove({ ...root, roles: ["admin"] }, record.id, 2), { status: 403 });
    await assert.rejects(fresh.remove(user, record.id, 2), { status: 403 });
    await assert.rejects(fresh.remove(root, record.id, 1), { status: 409 });
    const competing = await Promise.allSettled([
      fresh.save(user, record.id, overtimeInput({ revision: 2, content: "删除前并发更新" })), fresh.remove(root, record.id, 2),
    ]);
    assert.equal(competing.filter(result => result.status === "fulfilled").length, 1, "super-admin deletion shares the owner's edit lock");
    const remaining = (await fresh.list(user, 2026)).records;
    if (remaining.length) await fresh.remove(root, record.id, remaining[0]!.revision);
    assert.deepEqual(await fresh.years(user), []);
    await assert.rejects(fresh.remove(root, record.id, 2), { status: 404 });
  } finally { await database.close(); await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await control.close(); }
});
