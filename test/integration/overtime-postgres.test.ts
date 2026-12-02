import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { OVERTIME_MIGRATION, PostgresDatabase } from "../../src/storage/database.js";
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
    await database.query(OVERTIME_MIGRATION.sql);
    await database.query(await readFile("deploy/sql/overtime.sql", "utf8"));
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
    await fresh.remove(user, record.id, 2); assert.deepEqual(await fresh.years(user), []);
  } finally { await database.close(); await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await control.close(); }
});
