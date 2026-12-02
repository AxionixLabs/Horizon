import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";

test("PostgreSQL persists one-time P0 ordering, serializes concurrent moves and rolls back failed promotions", { skip: !process.env.TASK_CATALOG_TEST_PG, timeout: 20000 }, async () => {
  const schema = `task_order_${randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: process.env.TASK_CATALOG_TEST_PG, options: `-c search_path=${schema} -c statement_timeout=5000` });
  const f = await releaseFlowHttp();
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
    await pool.query(`CREATE TABLE release_testing_candidates(id text PRIMARY KEY, project_id text, data jsonb, updated_at timestamptz);
      CREATE TABLE release_testing_projects(id text PRIMARY KEY, data jsonb, updated_at timestamptz);
      CREATE TABLE release_testing_settings(key text PRIMARY KEY, data jsonb, updated_at timestamptz);
      CREATE TABLE release_testing_evidence(id text PRIMARY KEY, candidate_id text, data jsonb, created_at timestamptz)`);
    const database = { query: pool.query.bind(pool), async withConnection<T>(run: (client: SqlExecutor) => Promise<T>) {
      const client = await pool.connect(); try { return await run(client); } finally { client.release(); }
    } };
    const repository = new PostgresReleaseTestingRepository(database), service = new ReleaseTestingService(repository);
    for (const project of await f.repository.listProjects()) await repository.saveProject(project);
    await repository.savePersonnel(await f.repository.listPersonnel()); await repository.saveTargets(await f.repository.listTargets());
    const a = await f.create([], "A"), b = await f.create([], "B");
    await repository.saveCandidate(a); await repository.saveCandidate(b);
    const create = (title: string) => service.createCandidate({ projectId: f.project.id, title, priority: "P0", linkedTargets: [], assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, flowActor());
    await Promise.all([create("P0 A"), create("P0 B"), service.updateCandidate(b.id, { priority: "P0" }, flowActor())]);
    let order = await repository.taskOrder();
    assert.equal(order.length, 4); assert.equal(new Set(order.map(task => task.sortOrder)).size, 4);
    assert.equal(order.at(-1)?.id, a.id, "ordinary task remains behind all three P0 transitions");
    await Promise.all([service.moveTask("", b.id, "", "last"), service.updateCandidate(b.id, { priority: "P0", title: "并发修改" }, flowActor())]);
    assert.equal((await repository.taskOrder()).at(-1)?.id, b.id);
    assert.equal((await repository.findCandidate(b.id))?.title, "并发修改");
    await service.updateCandidate(b.id, { priority: "P2" }, flowActor());
    const before = await repository.listCandidates(), evidence = await repository.listEvidence();
    await pool.query(`CREATE FUNCTION reject_history() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'history unavailable'; END $$;
      CREATE TRIGGER fail_history BEFORE INSERT ON release_testing_evidence FOR EACH ROW EXECUTE FUNCTION reject_history()`);
    await assert.rejects(service.updateCandidate(b.id, { priority: "P0", title: "应回滚" }, flowActor()), /history unavailable/);
    await assert.rejects(create("应回滚的新建 P0"), /history unavailable/);
    assert.deepEqual(await repository.listCandidates(), before);
    assert.deepEqual(await repository.listEvidence(), evidence);
    await pool.query("DROP TRIGGER fail_history ON release_testing_evidence");
    await service.updateCandidate(b.id, { priority: "P0" }, flowActor());
    order = await new PostgresReleaseTestingRepository(database).taskOrder();
    assert.equal(order[0]?.id, b.id); assert.equal(order.length, 4);
    assert.equal((await repository.findCandidate(b.id))?.title, "并发修改");
  } finally {
    try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await pool.end(); await f.close(); }
  }
});
