import assert from "node:assert/strict";
import { it } from "node:test";
import { InvalidationFeed } from "../../src/core/invalidation-feed.js";
import { observeReleaseRepository } from "../../src/release-testing/observable-repository.js";
import { InMemoryReleaseTestingRepository, PostgresReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import type { SqlExecutor } from "../../src/storage/database.js";

it("coalesces invalidations for a slow reader and cleans up abort, heartbeat and module shutdown", async () => {
  const feed = new InvalidationFeed(), controller = new AbortController();
  const stream = feed.stream(controller.signal, 5);
  assert.match((await stream.next()).value!, /event: ready/);
  feed.invalidate(); feed.invalidate(); feed.invalidate();
  assert.match((await stream.next()).value!, /event: change/);
  const keepAlive = setTimeout(() => {}, 100);
  assert.match((await stream.next()).value!, /event: heartbeat/); clearTimeout(keepAlive);
  const pending = stream.next(); controller.abort(); assert.equal((await pending).done, true);
  const ended = feed.stream(AbortSignal.abort()); assert.equal((await ended.next()).done, true);
  const second = feed.stream(); await second.next(); const final = second.next(); feed.close(); assert.equal((await final).done, true);
});

it("signals committed task changes once and never publishes a rolled-back transaction", async () => {
  const raw = new InMemoryReleaseTestingRepository(), repository = observeReleaseRepository(raw);
  assert.equal(observeReleaseRepository(raw), repository); assert.equal(observeReleaseRepository(repository), repository);
  const service = new ReleaseTestingService(repository), project = await service.createProject({ name: "Home", owner: "QA" });
  const task = await service.createCandidate({ projectId: project.id, title: "同步验证", owner: "QA" });
  const initialEvidence = await repository.listEvidence(task.id);
  let changes = 0; const stop = repository.changes.subscribe(() => { changes++; });
  const stopBroken = repository.changes.subscribe(() => { throw new Error("broken subscriber"); });
  await repository.withCandidateLock(task.id, async tx => {
    await tx.saveCandidate({ ...task, title: "after" }); await tx.saveCandidate({ ...task, title: "committed" });
    assert.equal(changes, 0);
  });
  assert.equal(changes, 1); assert.equal((await repository.findCandidate(task.id))?.title, "committed");
  await assert.rejects(repository.withCandidateLock(task.id, async tx => { await tx.saveCandidate({ ...task, title: "rollback" }); throw new Error("rollback"); }));
  assert.equal(changes, 1); assert.equal((await repository.findCandidate(task.id))?.title, "committed");
  await repository.withCandidateLock(task.id, tx => tx.findCandidate(task.id)); assert.equal(changes, 1);
  await repository.saveTargets(await repository.listTargets()); await repository.saveCompatibilityMatrix(await repository.listCompatibilityMatrix());
  await repository.savePersonnel(await repository.listPersonnel());
  await repository.saveAttachment({ id: "file", candidateId: task.id, fileName: "test.txt", mediaType: "text/plain", data: Buffer.from("x"), size: 1, createdAt: task.createdAt });
  assert.equal((await repository.readAttachment("file"))?.fileName, "test.txt");
  assert.equal((await repository.listAttachments(task.id)).length, 1); assert.deepEqual(await repository.listEvidence(task.id), initialEvidence);
  assert.equal((await repository.listCandidates()).length, 1); assert.equal((await repository.listProjects()).length, 1);
  await repository.deleteCandidate(task.id); await repository.deleteProject(project.id);
  assert.equal(changes, 7); stop(); stopBroken();
});

it("waits for PostgreSQL COMMIT rather than emitting from transactional saveCandidate", async () => {
  const statements: string[] = []; let signals = 0, failCommit = false;
  const client: SqlExecutor = { async query(sql) { statements.push(sql); assert.equal(signals, 0); if (failCommit && sql === "COMMIT") throw new Error("commit failed"); return { rows: [], rowCount: 0, command: "", oid: 0, fields: [] }; } };
  const repo = observeReleaseRepository(new PostgresReleaseTestingRepository({ ...client, withConnection: run => run(client) }));
  repo.changes.subscribe(() => { signals++; });
  await repo.withCandidateLock("task", tx => tx.deleteCandidate("task")); assert.equal(signals, 1); assert.equal(statements.at(-1), "COMMIT");
  signals = 0; failCommit = true;
  await assert.rejects(repo.withCandidateLock("task", tx => tx.deleteCandidate("task")), /commit failed/);
  assert.equal(signals, 0); assert.equal(statements.at(-1), "ROLLBACK");
});
