import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "pg";
import { PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { TaskAttachmentCategory, TaskAttachmentSummary } from "../../src/release-testing/types.js";
import type { SqlExecutor } from "../../src/storage/database.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";

test("attachment uploads snapshot the authenticated user for every category and reject forged identities", async () => {
  const actor = { ...flowActor(), displayName: "周宁" };
  const f = await releaseFlowHttp([], { root: actor });
  try {
    const task = await f.create();
    const upload = (category: TaskAttachmentCategory, forged = false, user = "root") => {
      const form = new FormData();
      form.set("attachment", new Blob(["proof"], { type: "application/pdf" }), `${category}.pdf`);
      form.set("category", category);
      if (category !== "requirement") form.set("targetId", "home-android");
      if (forged) form.set("uploadedBy", JSON.stringify({ id: "other-user", name: "伪造姓名" }));
      return fetch(`${f.base}/api/v1/management/tasks/${task.id}/attachment`, { method: "POST", body: form, headers: { "x-test-actor": user } });
    };
    for (const category of ["requirement", "submission", "testing"] as const) assert.equal((await upload(category)).status, 201);
    assert.equal((await upload("testing", true)).status, 400);
    assert.equal((await upload("testing", false, "member")).status, 403);
    actor.displayName = "改名后";
    const files = (await f.json<{ attachments: TaskAttachmentSummary[] }>(`/api/v1/management/tasks/${task.id}`)).attachments;
    assert.equal(files.length, 3);
    for (const file of files) {
      assert.deepEqual(file.uploadedBy, { id: "root", name: "周宁" });
      assert.equal(file.size, 5);
      assert.equal(typeof file.createdAt, "string");
      assert.equal(file.targetId, file.category === "requirement" ? undefined : "home-android");
      assert.equal("data" in file, false);
      const download = await fetch(`${f.base}/api/v1/management/task-attachments/${file.id}`);
      assert.equal(download.status, 200);
      assert.equal(await download.text(), "proof");
    }
    const read = (await f.repository.readAttachment(files[0]!.id))!;
    read.uploadedBy!.name = "不能修改已存姓名";
    assert.equal((await f.repository.readAttachment(read.id))?.uploadedBy?.name, "周宁");
  } finally { await f.close(); }
});

test("PostgreSQL retains uploader snapshots across repository recreation and repeated migration, with atomic upload rollback", { skip: !process.env.RELAYHUB_TEST_POSTGRES_URL }, async () => {
  const client = new Client({ connectionString: process.env.RELAYHUB_TEST_POSTGRES_URL });
  await client.connect();
  const f = await releaseFlowHttp();
  try {
    await client.query(`CREATE TEMP TABLE release_testing_attachments (id text PRIMARY KEY, candidate_id text, file_name text, media_type text, size integer, data bytea, created_at timestamptz, category text, target_id text);
      CREATE TEMP TABLE release_testing_candidates (id text PRIMARY KEY, project_id text, data jsonb, updated_at timestamptz);
      CREATE TEMP TABLE release_testing_projects (id text PRIMARY KEY, data jsonb, updated_at timestamptz);
      CREATE TEMP TABLE release_testing_settings (key text PRIMARY KEY, data jsonb, updated_at timestamptz)`);
    const migration = await readFile("deploy/sql/task-attachment-uploader.sql", "utf8");
    await client.query(migration);
    const database = { query: client.query.bind(client), withConnection: <T>(run: (executor: SqlExecutor) => Promise<T>) => run(client) };
    const repository = new PostgresReleaseTestingRepository(database);
    const task = await f.create();
    await repository.saveCandidate(task);
    for (const project of await f.repository.listProjects()) await repository.saveProject(project);
    const service = new ReleaseTestingService(repository);
    const actor = { ...flowActor(), displayName: "周宁" };
    for (const category of ["requirement", "submission", "testing"] as const) {
      await service.addAttachment(task.id, { fileName: `${category}.pdf`, mediaType: "application/pdf", size: 5, data: Buffer.from("proof") }, category, category === "requirement" ? undefined : "home-android", actor);
    }
    const files = await repository.listAttachments(task.id);
    assert.equal(files.length, 3);
    assert.deepEqual(await repository.countAttachments([task.id, "missing-task"]), { [task.id]: 3 });
    actor.displayName = "改名后";
    await client.query(migration);
    const reopened = new PostgresReleaseTestingRepository(database);
    assert.deepEqual(await reopened.listAttachments(), files);
    for (const file of files) {
      assert.deepEqual(file.uploadedBy, { id: "root", name: "周宁" });
      const stored = (await reopened.readAttachment(file.id))!;
      assert.deepEqual(stored.uploadedBy, file.uploadedBy);
      assert.deepEqual(stored.data, Buffer.from("proof"));
      assert.equal(stored.category, file.category);
      assert.equal(stored.targetId, file.targetId);
    }
    const before = await repository.findCandidate(task.id);
    await client.query(`CREATE FUNCTION pg_temp.reject_attachment_task_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected task failure'; END $$;
      CREATE TRIGGER reject_update BEFORE UPDATE ON release_testing_candidates FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_attachment_task_update()`);
    await assert.rejects(service.addAttachment(task.id, { fileName: "failed.pdf", mediaType: "application/pdf", size: 1, data: Buffer.from("x") }, "testing", "home-android", actor), /injected task failure/);
    assert.deepEqual(await reopened.listAttachments(), files);
    assert.deepEqual(await reopened.findCandidate(task.id), before);
  } finally { await f.close(); await client.end(); }
});
