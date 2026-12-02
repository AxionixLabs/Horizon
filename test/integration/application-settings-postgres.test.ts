import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { Pool } from "pg";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { recentApplicationTasks, updateApplicationSettings } from "../../src/release-testing/application-settings.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";

it("PostgreSQL retains saved links, atomically edits owners and independently projects the latest project tasks", { skip: !process.env.APPLICATION_SETTINGS_TEST_PG, timeout: 20000 }, async () => {
  const schema = `applications_${randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: process.env.APPLICATION_SETTINGS_TEST_PG, options: `-c search_path=${schema} -c statement_timeout=5000` });
  const f = await releaseFlowHttp();
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
    await pool.query(`CREATE TABLE release_testing_candidates(id text PRIMARY KEY, project_id text, data jsonb, updated_at timestamptz);
      CREATE TABLE release_testing_projects(id text PRIMARY KEY, data jsonb, updated_at timestamptz);
      CREATE TABLE release_testing_settings(key text PRIMARY KEY, data jsonb, updated_at timestamptz)`);
    const database = { query: pool.query.bind(pool), async withConnection<T>(run: (client: SqlExecutor) => Promise<T>) {
      const client = await pool.connect(); try { return await run(client); } finally { client.release(); }
    } };
    const repo = new PostgresReleaseTestingRepository(database);
    const project = { ...(await f.repository.listProjects())[0]!, id: "tool-a", business: "productivity" as const };
    await repo.saveProject(project); await repo.savePersonnel(await f.repository.listPersonnel());
    const old = { revision: 8, projectUrls: { "tool-a": "http://192.168.2.85/", "tool-b": "" }, blackHoleUrl: "", supernovaUrl: "https://example.test/nova" };
    await pool.query("INSERT INTO release_testing_settings VALUES ('galaxy-links', $1::jsonb, now())", [JSON.stringify(old)]);
    assert.deepEqual(await repo.getApplicationSettings(), { ...old, projectOwnerIds: {}, modules: {}, blackHoleName: "AppServerX", supernovaName: "ProxyMind" });
    const updated = await updateApplicationSettings(repo, { revision: 8, kind: "project", projectId: project.id, ownerId: "owner-person", url: "https://example.test/tool" });
    const reopened = new PostgresReleaseTestingRepository(database);
    assert.deepEqual(await reopened.getApplicationSettings(), updated);
    assert.equal(updated.projectUrls["tool-b"], ""); assert.equal(updated.blackHoleUrl, "");
    const concurrent = await Promise.allSettled([
      updateApplicationSettings(repo, { revision: updated.revision, kind: "black-hole", name: "引力服务", url: "https://example.test/black" }),
      updateApplicationSettings(reopened, { revision: updated.revision, kind: "supernova", name: "星云工具", url: "https://example.test/super" }),
    ]);
    assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(concurrent.filter(result => result.status === "rejected").length, 1);
    assert.equal((await repo.getApplicationSettings()).projectOwnerIds[project.id], "owner-person");
    const renamed = await updateApplicationSettings(repo, { revision: (await repo.getApplicationSettings()).revision, kind: "supernova", name: "自定义星云", url: "https://example.test/nova" });
    assert.deepEqual(await reopened.getApplicationSettings(), renamed, "custom display names survive reopening the repository");
    const moduleSettings = await updateApplicationSettings(repo, { revision: (await repo.getApplicationSettings()).revision, kind: "module", moduleId: "plants", projectId: project.id, ownerId: "owner-person" });
    assert.deepEqual((await reopened.getApplicationSettings()).modules, { plants: { projectId: project.id, ownerId: "owner-person" } });
    assert.equal(moduleSettings.projectUrls[project.id], updated.projectUrls[project.id]);
    const template = await f.create();
    for (const [id, projectId, date, archived] of [
      ["a-older", "tool-a", "2026-12-01T00:00:00.000Z", false],
      ["a-latest", "tool-a", "2026-12-02T00:00:00.000Z", false],
      ["a-same-time", "tool-a", "2026-12-02T00:00:00.000Z", false],
      ["a-archived", "tool-a", "2026-12-03T00:00:00.000Z", true],
      ["b-latest", "tool-b", "2026-12-03T00:00:00.000Z", false],
      ["unrelated", "another", "2026-12-04T00:00:00.000Z", false],
    ] as const) await repo.saveCandidate({ ...template, id, projectId, title: id, updatedAt: date, archivedAt: archived ? date : undefined });
    const latest = await repo.latestProjectTasks(["tool-a", "tool-b", "empty"]);
    assert.deepEqual(latest.map(task => task.id), ["a-latest", "b-latest"]);
    assert.deepEqual(latest, recentApplicationTasks(await repo.listCandidates(), ["tool-a", "tool-b"]));
    assert(latest.every(task => Object.keys(task).sort().join(",") === "id,projectId,title,updatedAt"));
    assert.deepEqual(await repo.latestProjectTasks([]), []);
    await pool.query("DELETE FROM release_testing_candidates WHERE id=$1", ["a-latest"]);
    assert.equal((await reopened.latestProjectTasks(["tool-a"]))[0]?.id, "a-same-time");
    const persisted = (await pool.query<{ data: unknown }>("SELECT data FROM release_testing_settings WHERE key='galaxy-links'")).rows[0]!.data;
    assert.deepEqual(persisted, await repo.getApplicationSettings());
  } finally {
    try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await pool.end(); await f.close(); }
  }
});
