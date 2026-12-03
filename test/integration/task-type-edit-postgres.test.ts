import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { Pool } from "pg";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";

it("PostgreSQL commits type history with its task, rejects concurrent stale edits and rolls back failed history writes", { skip: !process.env.TASK_CATALOG_TEST_PG, timeout: 20000 }, async () => {
  const schema = `task_type_${randomUUID().replaceAll("-", "")}`;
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
    const task = await f.create(); await repository.saveCandidate(task);
    const results = await Promise.allSettled([
      service.updateCandidate(task.id, { taskType: "系统兼容", expectedUpdatedAt: task.updatedAt }, flowActor("admin")),
      service.updateCandidate(task.id, { taskType: "版本回归", expectedUpdatedAt: task.updatedAt }, flowActor()),
    ]);
    const saved = results.filter(result => result.status === "fulfilled"), rejected = results.filter(result => result.status === "rejected");
    assert.equal(saved.length, 1); assert.equal(rejected.length, 1);
    assert.match(String(rejected[0]!.reason), /任务已被更新/);
    const current = (await new PostgresReleaseTestingRepository(database).findCandidate(task.id))!;
    assert.equal(current.taskType, saved[0]!.value.taskType);
    assert.deepEqual(current.targetProgress, task.targetProgress); assert.equal(current.sortOrder, task.sortOrder);
    const history = await repository.listEvidence(task.id);
    assert.equal(history.length, 1);
    assert.deepEqual(history[0]!.activity, { type: "taskType", actor: current.taskType === "系统兼容" ? { id: "admin", name: "admin" } : { id: "root", name: "root" }, before: task.taskType, after: current.taskType });
    await service.updateCandidate(task.id, { taskType: current.taskType }, flowActor());
    assert.deepEqual(await repository.listEvidence(task.id), history);
    const before = await repository.findCandidate(task.id);
    await pool.query(`CREATE FUNCTION reject_history() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'history unavailable'; END $$;
      CREATE TRIGGER fail_history BEFORE INSERT ON release_testing_evidence FOR EACH ROW EXECUTE FUNCTION reject_history()`);
    await assert.rejects(service.updateCandidate(task.id, { taskType: "技术预研" }, flowActor()), /history unavailable/);
    assert.deepEqual(await repository.findCandidate(task.id), before);
    assert.deepEqual(await repository.listEvidence(task.id), history);
  } finally {
    try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await pool.end(); await f.close(); }
  }
});
