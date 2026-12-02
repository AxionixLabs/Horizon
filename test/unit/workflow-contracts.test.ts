import assert from "node:assert/strict";
import { it } from "node:test";
import { WorkflowRegistry } from "../../src/workflows/registry.js";
import { artifact, hash, json, object, scope, snapshot, timestamp } from "../../src/workflows/validation.js";
import { workFact, workOutput, workScope, workflow } from "../helpers/workflow-fixture.js";

it("freezes a canonical bounded fact snapshot without attributing actor to subject", () => {
  const fact = workFact({ actorId: "administrator" });
  const result = snapshot([fact], workScope, "2026-12-02T01:00:00Z");
  fact.data.after = 0;
  assert.equal(result.facts[0]!.data.after, 80);
  assert.deepEqual(result.facts[0]!.subjectIds, ["person-1"]);
  assert.equal(result.facts[0]!.actorId, "administrator");
  assert.equal(hash({ b: 1, a: 2 }), hash({ a: 2, b: 1 }));
  assert.notEqual(hash({ value: 2 }), hash({ value: 3 }));
});

it("rejects invalid JSON, dates, unknown keys, oversized and out-of-scope facts", () => {
  for (const value of [undefined, NaN, Infinity, new Date(), { x: undefined }, JSON.parse('{"__proto__":{}}')]) assert.throws(() => json(value));
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  assert.throws(() => json(cyclic));
  assert.throws(() => json("a".repeat(64_001)));
  assert.throws(() => timestamp("2026-02-30T00:00:00Z"));
  assert.throws(() => scope({ ...workScope, extra: true }));
  assert.throws(() => scope({ ...workScope, from: workScope.until }));
  assert.throws(() => scope({ ...workScope, subjectIds: ["*"] }));
  for (const fact of [workFact({ projectId: "other" }), workFact({ subjectIds: ["other"] }), workFact({ occurredAt: workScope.until })]) {
    assert.throws(() => snapshot([fact], workScope, workScope.until), /fact_out_of_scope/);
  }
  assert.throws(() => snapshot([workFact(), workFact({ id: "fact-2" })], workScope, workScope.until), /duplicate_fact/);
  assert.throws(() => snapshot(Array.from({ length: 201 }, () => workFact()), workScope, workScope.until));
});

it("binds artifact hashes to source snapshots and rejects fabricated citations", () => {
  const facts = snapshot([workFact()], workScope, workScope.until);
  const result = artifact(workOutput, facts, object);
  assert.notEqual(result.hash, artifact(workOutput, snapshot([workFact({ revision: "r2" })], workScope, workScope.until), object).hash);
  assert.throws(() => artifact({ ...workOutput, evidenceIds: ["invented"] }, facts, object), /invalid_evidence/);
  assert.throws(() => artifact({ ...workOutput, permissions: ["admin"] }, facts, object));
  assert.throws(() => artifact({ ...workOutput, actions: [{ tool: "unknown" }] }, facts, object));
  assert.throws(() => artifact(workOutput, facts, () => { throw new Error("invalid business shape"); }));
});

it("pins workflow versions and keeps unregister idempotent and registrations immutable", () => {
  const registry = new WorkflowRegistry(), definition = workflow();
  const remove = registry.register(definition);
  definition.instructions = "mutated";
  assert.notEqual(registry.workflow(definition.id, "1").instructions, definition.instructions);
  assert.throws(() => registry.register(definition), /duplicate_definition/);
  assert.throws(() => registry.workflow(definition.id, "2"), /workflow_unavailable/);
  assert.throws(() => registry.register(workflow({ allowedActions: ["write@1"] })), /invalid_definition/);
  remove(); registry.register(definition); remove();
  assert.equal(registry.status().workflows, 1);
});
