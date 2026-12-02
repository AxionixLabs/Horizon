import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { WorkflowRepository } from "../../src/workflows/repository.js";
import type { WorkRun } from "../../src/workflows/types.js";
import { hash } from "../../src/workflows/validation.js";
import { definitionHash } from "../../src/workflows/access.js";
import { workflow } from "./workflow-fixture.js";
import { workPrincipal, workScope } from "./workflow-fixture.js";

export function workRun(overrides: Partial<WorkRun> = {}): WorkRun {
  return { id: randomUUID(), revision: 1, owner: { kind: workPrincipal.kind, id: workPrincipal.id }, keyHash: hash(randomUUID()), requestHash: hash({}),
    workflowId: "sample.draft", workflowVersion: "1", definitionHash: definitionHash(workflow()), permissions: ["sample:read"], mode: "draft", scope: structuredClone(workScope), input: {}, status: "queued",
    createdAt: "2026-12-02T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z", receipts: [], ...overrides };
}
export async function repositoryContract(repository: WorkflowRepository) {
  const source = workRun();
  const admissions = await Promise.all([repository.create(source, 10), repository.create({ ...source, id: randomUUID() }, 10)]);
  assert.equal(admissions.filter(result => result.created).length, 1);
  assert.equal(admissions[0]!.run.id, admissions[1]!.run.id);
  assert.equal((await repository.findRequest(source.owner, source.keyHash))?.id, source.id);
  assert.equal(await repository.findRequest({ kind: "service", id: source.owner.id }, source.keyHash), undefined);
  await assert.rejects(repository.create({ ...source, requestHash: "other" }, 10), /idempotency_conflict/);
  admissions[0]!.run.input.changed = true;
  assert.deepEqual((await repository.get(source.id))!.input, {});
  const updates = await Promise.all([repository.replace({ ...source, status: "collecting", revision: 2 }, 1), repository.replace({ ...source, status: "cancelled", revision: 2 }, 1)]);
  assert.equal(updates.filter(Boolean).length, 1);
  const stored = (await repository.get(source.id))!;
  assert.equal(await repository.replace({ ...stored, revision: 3, owner: { kind: "user", id: "other" } }, 2), false);
  const cancelled = { ...stored, status: "cancelled" as const, revision: 3 };
  assert.equal(await repository.replace(cancelled, 2), true);
  assert.equal(await repository.replace({ ...stored, revision: 3 }, 2), false);
  const second = workRun({ createdAt: "2026-12-02T11:00:00.000Z" });
  await repository.create(second, 10);
  await repository.create(workRun({ owner: { kind: "service", id: source.owner.id } }), 10);
  const firstPage = await repository.list({ owner: source.owner, limit: 1 });
  assert.equal(firstPage[0]!.id, second.id);
  const nextPage = await repository.list({ owner: source.owner, before: { id: second.id, createdAt: second.createdAt }, limit: 1 });
  assert.equal(nextPage[0]!.id, source.id);
  assert.equal((await repository.list({ owner: { kind: "user", id: "other" }, limit: 10 })).length, 0);
  await assert.rejects(repository.list({ owner: source.owner, limit: 0 }));
  const lease = { token: "worker", until: "2026-12-02T12:00:00.000Z" };
  await repository.replace({ ...second, revision: 2, status: "generating", lease }, 1);
  assert.equal((await repository.runnable("2026-12-02T11:00:00.000Z", 10)).some(run => run.id === second.id), false);
  assert.equal((await repository.runnable("2026-12-02T12:01:00.000Z", 10)).some(run => run.id === second.id), true);
  assert.deepEqual(await repository.runnable("2026-12-02T12:01:00.000Z", 10, ["another.workflow"]), []);
  assert.deepEqual(await repository.runnable("2026-12-02T12:01:00.000Z", 10, []), []);
  assert.equal((await repository.runnable("2026-12-02T12:01:00.000Z", 10, [second.workflowId])).some(run => run.id === second.id), true);
  await assert.rejects(repository.create(workRun(), 1), /queue_full/);
}
