import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import { PostgresDatabase } from "../../src/storage/database.js";
import { PostgresWorkflowRepository } from "../../src/workflows/repository.js";
import { InMemoryReleaseTestingRepository, PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { PersonalTaskFacts } from "../../src/work-facts/task-activity.js";
import { OvertimeDraftService } from "../../src/overtime/draft-service.js";
import { draftDay } from "../../src/overtime/draft-workflow.js";
import { draftModelResult, draftUser, seedPersonalActivity } from "../helpers/overtime-ai-fixture.js";
import { PostgresAiSettingsRepository } from "../../src/ai-settings/repository.js";

it("queries the same personal facts on PostgreSQL and recovers persisted drafts without another model call", { skip: !process.env.WORKFLOW_TEST_DATABASE_URL }, async () => {
  const url = new URL(process.env.WORKFLOW_TEST_DATABASE_URL!);
  assert(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
  const schema = `overtime_ai_${randomUUID().replaceAll("-", "")}`, admin = new PostgresDatabase(url.href);
  await admin.query(`CREATE SCHEMA ${schema}`); url.searchParams.set("options", `-csearch_path=${schema}`);
  const database = new PostgresDatabase(url.href); let host: OvertimeDraftService | undefined;
  try {
    // Existing task tables, isolated to this fixture. Feature DDL remains exclusively in deploy/sql.
    await database.query(`CREATE TABLE release_testing_candidates(id text PRIMARY KEY,project_id text,data jsonb,updated_at timestamptz);
      CREATE TABLE release_testing_projects(id text PRIMARY KEY,data jsonb,updated_at timestamptz);
      CREATE TABLE release_testing_evidence(id text PRIMARY KEY,candidate_id text,data jsonb,created_at timestamptz);
      CREATE TABLE release_testing_settings(key text PRIMARY KEY,data jsonb,updated_at timestamptz);`);
    const memory = new InMemoryReleaseTestingRepository(), first = await seedPersonalActivity(memory);
    const foreign = await seedPersonalActivity(memory, "other-account"), support = await seedPersonalActivity(memory);
    await memory.saveCandidate({ ...support.task, assignees: { ownerId: foreign.person.id, supportIds: [first.person.id], relatedIds: [] } });
    await memory.saveCandidate({ ...foreign.task, assignees: { ownerId: foreign.person.id, supportIds: [], relatedIds: [first.person.id] } });
    for (let i = 0; i < 70; i++) await memory.appendEvidence({ ...foreign.evidence, id: randomUUID(),
      activity: { ...foreign.evidence.activity!, actor: { id: draftUser.id, name: "同名人员" } } });
    await memory.appendEvidence({ ...first.evidence, id: randomUUID(), createdAt: "2026-11-30T16:00:00.000Z" });
    await memory.appendEvidence({ ...first.evidence, id: randomUUID(), createdAt: "2026-12-01T16:00:00.000Z" });
    for (const workAttribution of [undefined, null, { personnelId: first.person.id, userId: "different-binding", participation: "owner" as const }]) {
      for (let i = 0; i < 20; i++) await memory.appendEvidence({ ...first.evidence, id: randomUUID(), activity: { ...first.evidence.activity!, workAttribution } });
    }
    const tasks = new PostgresReleaseTestingRepository(database);
    await tasks.savePersonnel(await memory.listPersonnel());
    await tasks.saveTargets(await memory.listTargets());
    for (const project of await memory.listProjects()) await tasks.saveProject(project);
    for (const task of await memory.listCandidates()) await tasks.saveCandidate(task);
    for (const evidence of await memory.listEvidence()) await tasks.appendEvidence(evidence);
    for (const file of ["ai-workflows.sql", "ai-capability-settings.sql", "ai-capability-prompts.sql", "personal-work-facts.sql"]) {
      const sql = await readFile(`deploy/sql/${file}`, "utf8"); await database.query(sql); await database.query(sql);
    }
    const settings = new PostgresAiSettingsRepository(database);
    assert.deepEqual(await settings.get("overtime.draft"), { enabled: false, revision: 0 });
    const writes = await Promise.all([settings.save("overtime.draft", true, 0), settings.save("overtime.draft", true, 0)]);
    assert.equal(writes.filter(Boolean).length, 1);
    await database.query(await readFile("deploy/sql/ai-capability-settings.sql", "utf8"));
    assert.deepEqual(await new PostgresAiSettingsRepository(database).get("overtime.draft"), { enabled: true, revision: 1 });
    assert.equal(await settings.save("overtime.draft", false, 0), undefined);
    assert.equal(await settings.save("missing", true, 8), undefined);
    assert.deepEqual(await settings.save("overtime.draft", false, 1), { enabled: false, revision: 2 });
    const presets = await readFile("deploy/sql/ai-capability-presets.sql", "utf8");
    await database.query(presets);
    const seeded = await settings.get("overtime.draft");
    assert.equal(seeded.enabled, false); // Existing administrator choice survives initial prompt seeding.
    assert.equal(seeded.revision, 3); assert.match(seeded.prompt!, /日常登记/);
    await settings.save("overtime.draft", true, 3, "自定义的写作口径");
    await database.query(presets); await database.query(presets);
    assert.deepEqual(await settings.get("overtime.draft"), { enabled: true, revision: 4, prompt: "自定义的写作口径" });
    await database.query("DELETE FROM ai_capability_settings WHERE id = 'overtime.draft'");
    await database.query(presets); // Brand-new installation receives the explicitly authorized enabled preset.
    assert.equal((await settings.get("overtime.draft")).enabled, true);
    assert.equal((await settings.get("overtime.draft")).revision, 1);
    const day = draftDay("2026-12-01"), facts = new PersonalTaskFacts(tasks);
    assert.deepEqual(await facts.read(draftUser, day.from, day.until), await new PersonalTaskFacts(memory).read(draftUser, day.from, day.until));
    assert.deepEqual(new Set((await facts.read(draftUser, day.from, day.until)).map(fact => fact.data.taskId)), new Set([first.task.id, support.task.id]));
    assert.deepEqual(await tasks.personalActivity({ actorId: draftUser.id, personnelId: "", personnelUserId: draftUser.personnelUserId!, from: day.from, until: day.until, limit: 51 }), []);
    const repository = new PostgresWorkflowRepository(database), access = async () => draftUser;
    host = new OvertimeDraftService(facts, repository, access, async request => draftModelResult(request), {}, async () => true, async () => "简短起草");
    const input = { date: day.date, requestId: randomUUID() }, submitted = await host.submit(draftUser, input);
    for (let i = 0; i < 200 && (await repository.get(submitted.id))?.status !== "succeeded"; i++) await delay(10);
    assert.equal((await host.get(draftUser, submitted.id)).status, "succeeded"); await host.close();
    host = new OvertimeDraftService(facts, new PostgresWorkflowRepository(database), access, async () => { throw new Error("must not regenerate a completed request"); }, {}, async () => true, async () => "简短起草");
    const recovered = await host.submit(draftUser, input); assert.equal(recovered.id, submitted.id); assert.equal(recovered.status, "succeeded");
    assert.equal(recovered.sources.length, 3);
    await tasks.saveCandidate({ ...first.task, linkedTargets: [] });
    const stale = await host.get(draftUser, submitted.id); assert.equal(stale.status, "failed"); assert.equal(stale.draft, undefined);
    await memory.saveCandidate({ ...first.task, linkedTargets: [] });
    assert.deepEqual(await facts.read(draftUser, day.from, day.until), await new PersonalTaskFacts(memory).read(draftUser, day.from, day.until));
  } finally { await host?.close(); await database.close(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.close(); }
});
