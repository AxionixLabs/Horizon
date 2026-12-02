import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { Pool } from "pg";
import { cloneCompatibilityMatrix } from "../../src/release-testing/compatibility.js";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { taskReportSources } from "../../src/test-reports/task-sources.js";
import type { SoftwareTarget } from "../../src/release-testing/types.js";

it("corrects stored compatibility data once without runtime aliases, preserves choices and rolls back incomplete catalogs", { skip: !process.env.RELAYHUB_TEST_POSTGRES_URL, timeout: 20_000 }, async () => {
  const schema = `compatibility_${randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: process.env.RELAYHUB_TEST_POSTGRES_URL, options: `-c search_path=${schema} -c statement_timeout=5000`, max: 1 });
  const client = await pool.connect();
  const sql = (await readFile("deploy/sql/compatibility-categories.sql", "utf8")).replaceAll("\r\n", "\n");
  const legacy = cloneCompatibilityMatrix();
  legacy.find(system => system.id === "browser")!.category = "desktop";
  legacy.find(system => system.id === "browser")!.versions[3]!.enabled = false;
  legacy.find(system => system.id === "android")!.targetPlatforms.push("android-tablet");
  legacy.find(system => system.id === "android")!.enabled = false;
  legacy.find(system => system.id === "android-tablet")!.versions.find(version => version.label === "16")!.enabled = false;
  legacy.find(system => system.id === "android-tablet")!.versions.reverse();
  const targets: SoftwareTarget[] = [
    { id: "phone", platform: "android", kind: "app", name: "Home", enabled: true },
    { id: "tablet", platform: "android-tablet", kind: "app", name: "Home", enabled: false },
  ];
  const stamp = "2026-01-01T00:00:00.000Z";
  const task = { id: "mixed", updatedAt: stamp, title: "保持已选范围", archivedAt: stamp, linkedTargets: ["phone", "tablet"],
    testing: { phone: { compatibilityVersionIds: ["android-16"] }, tablet: { content: "保留正文", compatibilityVersionIds: ["android-16", "android-tablet-16", "android-10", "android-tablet-17"] } },
    submissions: { tablet: { version: "1.0", compatibilityVersionIds: ["android-12", "android-tablet-12"] } } };
  const empty = { id: "empty", updatedAt: stamp, testing: { tablet: { compatibilityVersionIds: [] } } };
  const unset = { id: "unset", updatedAt: stamp, testing: { tablet: { content: "未配置" } } };
  const orphan = { id: "orphan", updatedAt: stamp, testing: { "deleted-target": { compatibilityVersionIds: ["android-16"] } } };
  const unknown = { id: "unknown", updatedAt: stamp, testing: { tablet: { compatibilityVersionIds: ["android-99", "android-16"] } } };
  const frozen = { id: "signed", model: { compatibilitySystems: [{ systemId: "android", versionId: "android-16" }] }, approvalState: "signed" };
  try {
    await client.query(`CREATE SCHEMA ${schema};
      CREATE TABLE release_testing_settings(key text PRIMARY KEY, data jsonb, updated_at timestamptz);
      CREATE TABLE release_testing_candidates(id text PRIMARY KEY, data jsonb, updated_at timestamptz);
      CREATE TABLE test_reports(id text PRIMARY KEY, data jsonb);`);
    await client.query("INSERT INTO release_testing_settings VALUES ('compatibility-matrix', $1, $3), ('targets', $2, $3), ('unrelated', '{}', $3)", [JSON.stringify(legacy), JSON.stringify(targets), stamp]);
    for (const value of [task, empty, unset, orphan, unknown]) await client.query("INSERT INTO release_testing_candidates VALUES ($1, $2, $3)", [value.id, JSON.stringify(value), stamp]);
    await client.query("INSERT INTO test_reports VALUES ($1, $2)", [frozen.id, JSON.stringify(frozen)]);
    await client.query(sql);
    const repository = new PostgresReleaseTestingRepository(client);
    const matrix = await repository.listCompatibilityMatrix();
    const expectedMatrix = structuredClone(legacy);
    expectedMatrix.find(system => system.id === "browser")!.category = "browser";
    expectedMatrix.find(system => system.id === "android")!.targetPlatforms = ["android"];
    assert.deepEqual(matrix, expectedMatrix, "enablement, version order and unrelated systems survive the correction");
    const updated = (await repository.findCandidate(task.id))!;
    assert.notEqual(updated.updatedAt, stamp, "changed tasks invalidate stale editor revisions");
    assert.deepEqual(updated, { ...task, updatedAt: updated.updatedAt,
      testing: { ...task.testing, tablet: { ...task.testing.tablet, compatibilityVersionIds: ["android-tablet-16", "android-tablet-10", "android-tablet-17"] } },
      submissions: { tablet: { ...task.submissions.tablet, compatibilityVersionIds: ["android-tablet-12"] } } });
    const sources = taskReportSources(updated, [{ targetId: "tablet", platform: "android-tablet", name: "Home", progress: "release-flow", status: "completed" }], matrix);
    assert.deepEqual(sources.systems.map(system => system.version), ["10", "16", "17"]);
    assert.match(sources.warnings.join("\n"), /已停用/);
    assert.doesNotMatch(sources.warnings.join("\n"), /无法在当前矩阵中解析/);
    for (const value of [empty, unset, orphan]) assert.deepEqual(await repository.findCandidate(value.id), value);
    assert.deepEqual((await repository.findCandidate("unknown"))?.testing?.tablet?.compatibilityVersionIds, ["android-99", "android-tablet-16"], "unknown selections are never silently deleted");
    assert.deepEqual((await client.query("SELECT data FROM test_reports")).rows[0].data, frozen);
    const beforeRepeat = await client.query("SELECT * FROM release_testing_candidates ORDER BY id");
    const settingsBeforeRepeat = await client.query("SELECT * FROM release_testing_settings ORDER BY key");
    await client.query(sql);
    assert.deepEqual((await client.query("SELECT * FROM release_testing_candidates ORDER BY id")).rows, beforeRepeat.rows);
    assert.deepEqual((await client.query("SELECT * FROM release_testing_settings ORDER BY key")).rows, settingsBeforeRepeat.rows);

    const incomplete = legacy.filter(system => system.id !== "android-tablet");
    await client.query("UPDATE release_testing_settings SET data = $1 WHERE key = 'compatibility-matrix'", [JSON.stringify(incomplete)]);
    await client.query("UPDATE release_testing_candidates SET data = $1 WHERE id = 'mixed'", [JSON.stringify(task)]);
    await assert.rejects(client.query(sql), /catalog is missing a selected version/);
    await client.query("ROLLBACK");
    assert.deepEqual((await client.query("SELECT data FROM release_testing_settings WHERE key = 'compatibility-matrix'")).rows[0].data, incomplete, "a failure also rolls back category changes");
    assert.deepEqual(await repository.findCandidate("mixed"), task);

    await client.query("DELETE FROM release_testing_settings WHERE key = 'compatibility-matrix'");
    await client.query(sql);
    assert.equal((await repository.listCompatibilityMatrix()).find(system => system.id === "browser")?.category, "browser", "unsaved catalogs use the corrected defaults");
    assert.deepEqual((await repository.findCandidate("mixed"))?.testing?.tablet?.compatibilityVersionIds, ["android-tablet-16", "android-tablet-10", "android-tablet-17"]);
  } finally {
    await client.query("ROLLBACK");
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    client.release(); await pool.end();
  }
});
