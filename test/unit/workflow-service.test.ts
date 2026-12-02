import assert from "node:assert/strict";
import { it } from "node:test";
import { WorkflowService } from "../../src/workflows/service.js";
import { WorkflowError } from "../../src/workflows/types.js";
import { snapshot } from "../../src/workflows/validation.js";
import { deferred, workAccess, workFact, workHarness, workInput, workOutput, workPrincipal, workResult, workScope, workflow } from "../helpers/workflow-fixture.js";

it("generates a bounded draft with frozen provenance and deduplicates explicit requests", async () => {
  const h = workHarness();
  const first = await h.service.submit(workPrincipal, workInput, "one");
  assert.equal((await h.service.submit(workPrincipal, workInput, "one")).created, false);
  await assert.rejects(h.service.submit(workPrincipal, { ...workInput, input: { changed: true } }, "one"), /idempotency_conflict/);
  const run = await h.service.runNext();
  assert.equal(run?.id, first.run.id);
  assert.equal(run?.status, "succeeded");
  assert.deepEqual(run?.artifact?.content, workOutput.content);
  assert.equal(run?.snapshot?.facts[0]?.revision, "r1");
  assert.equal(h.calls(), 1);
  assert.equal(await h.service.runNext(), undefined);
  assert.equal((await h.service.get(workPrincipal, first.run.id)).status, "succeeded");
  await assert.rejects(h.service.get({ kind: "user", id: "other" }, first.run.id), /access_denied/);
  await assert.rejects(h.service.submit(workPrincipal, { ...workInput, scope: { ...workScope, subjectIds: ["other"] } }, "two"), /access_denied/);
  await assert.rejects(h.service.submit(workPrincipal, { ...workInput, version: "2" }, "three"), /workflow_unavailable/);
});

it("rechecks current permission after collection and before returning model results", async () => {
  let allowed = true;
  const access: typeof workAccess = async (...args) => {
    if (!allowed) throw new Error("private policy details");
    return workAccess(...args);
  };
  const h = workHarness({ access, definition: workflow({ collect: async () => { allowed = false; return [workFact()]; } }) });
  await h.service.submit(workPrincipal, workInput, "one");
  assert.equal((await h.service.runNext())?.error, "access_denied");
  assert.equal(h.calls(), 0);
  allowed = true;
  const second = workHarness({ access, model: async () => { allowed = false; return workResult(); } });
  await second.service.submit(workPrincipal, workInput, "two");
  const run = await second.service.runNext();
  assert.equal(run?.status, "failed");
  assert.equal(run?.artifact, undefined);
});

it("rejects mismatched identity and missing permissions before admission", async () => {
  for (const principal of [{ ...workPrincipal, id: "other" }, { ...workPrincipal, permissions: [] }, { ...workPrincipal, passwordChangeRequired: true }]) {
    const h = workHarness({ access: async () => principal });
    await assert.rejects(h.service.submit(workPrincipal, workInput, "one"), /access_denied/);
    assert.equal((await h.repository.list({ owner: workPrincipal, limit: 10 })).length, 0);
  }
});

it("does not call the model after a source failure, oversized context or changed definition", async () => {
  const h = workHarness({ definition: workflow({ collect: async () => { throw new Error("secret database detail"); } }) });
  await h.service.submit(workPrincipal, workInput, "one");
  const failed = await h.service.runNext();
  assert.equal(failed?.error, "workflow_failed");
  assert.equal(h.calls(), 0);
  const small = workHarness({ settings: { maxModelChars: 1 } });
  await small.service.submit(workPrincipal, workInput, "two");
  assert.equal((await small.service.runNext())?.error, "model_context_limit");
  assert.equal(small.calls(), 0);
  const changed = workHarness();
  await changed.service.submit(workPrincipal, workInput, "three");
  changed.unregister(); changed.registry.register(workflow({ instructions: "New instructions must get a new version." }));
  assert.equal((await changed.service.runNext())?.error, "definition_changed");
  assert.equal(changed.calls(), 0);
});

it("rejects malformed model output, false citations and write actions in a draft", async () => {
  for (const text of ["not json", JSON.stringify({ ...workOutput, evidenceIds: ["fabricated"] }), JSON.stringify({ ...workOutput, actions: [{ tool: "write", version: "1", targetId: "x", expectedRevision: "r1", arguments: {} }] })]) {
    const h = workHarness({ model: async () => workResult(text) });
    await h.service.submit(workPrincipal, workInput, "one");
    const run = await h.service.runNext();
    assert.equal(run?.status, "failed");
    assert.equal(run?.artifact, undefined);
  }
});

it("cancellation wins over a model that ignores its abort signal", async () => {
  const entered = deferred<void>(), output = deferred<ReturnType<typeof workResult>>();
  const h = workHarness({ model: async () => { entered.resolve(); return output.promise; } });
  const { run } = await h.service.submit(workPrincipal, workInput, "one");
  const pending = h.service.runNext(); await entered.promise;
  const current = (await h.repository.get(run.id))!;
  const cancelled = await h.service.cancel(workPrincipal, run.id, current.revision);
  assert.equal(cancelled.status, "cancelled");
  output.resolve(workResult());
  assert.equal((await pending)?.status, "cancelled");
  assert.equal((await h.repository.get(run.id))?.artifact, undefined);
  assert.equal(h.calls(), 1);
});

it("times out without replaying a model call or accepting its late result", async () => {
  const output = deferred<ReturnType<typeof workResult>>();
  const h = workHarness({ model: () => output.promise, settings: { timeoutMs: 20 } });
  const { run } = await h.service.submit(workPrincipal, workInput, "one");
  assert.equal((await h.service.runNext())?.status, "needs-review");
  output.resolve(workResult());
  assert.equal(await h.service.runNext(), undefined);
  assert.equal((await h.repository.get(run.id))?.artifact, undefined);
  assert.equal(h.calls(), 1);
});

it("resumes a frozen read snapshot but never replays an interrupted generation", async () => {
  const h = workHarness({ definition: workflow({ collect: async () => { throw new Error("must reuse snapshot"); } }) });
  const { run } = await h.service.submit(workPrincipal, workInput, "one");
  await h.repository.replace({ ...run, revision: 2, status: "collecting", snapshot: snapshot([workFact()], workScope, workScope.until) }, 1);
  assert.equal((await h.service.runNext())?.status, "succeeded");
  const second = await h.service.submit(workPrincipal, workInput, "two");
  await h.repository.replace({ ...second.run, revision: 2, status: "generating" }, 1);
  const recovered = await h.service.runNext();
  assert.equal(recovered?.status, "needs-review");
  assert.equal(recovered?.error, "generation_outcome_unknown");
  assert.equal(h.calls(), 1);
});

it("a replacement worker fences out a late former lease holder", async () => {
  let time = Date.parse("2026-12-02T12:00:00Z");
  const entered = deferred<void>(), output = deferred<ReturnType<typeof workResult>>();
  const h = workHarness({ now: () => time, settings: { timeoutMs: 10_000 }, model: async () => { entered.resolve(); return output.promise; } });
  await h.service.submit(workPrincipal, workInput, "one");
  const pending = h.service.runNext(); await entered.promise;
  assert.equal(await h.service.runNext(), undefined);
  time += 16_000;
  const second = new WorkflowService(h.repository, h.registry, workAccess, async () => { assert.fail("must not call model again"); }, {}, () => time);
  assert.equal((await second.runNext())?.status, "needs-review");
  output.resolve(workResult());
  assert.equal((await pending)?.status, "needs-review");
});

it("closing interrupts generation and prevents further admission", async () => {
  const entered = deferred<void>(), output = deferred<ReturnType<typeof workResult>>();
  const h = workHarness({ model: async () => { entered.resolve(); return output.promise; } });
  await h.service.submit(workPrincipal, workInput, "one");
  const pending = h.service.runNext(); await entered.promise;
  await h.service.close();
  assert.equal((await pending)?.status, "needs-review");
  await assert.rejects(h.service.submit(workPrincipal, workInput, "two"), /workflow_stopped/);
  assert.equal(await h.service.runNext(), undefined);
  output.resolve(workResult());
  assert.throws(() => workHarness({ settings: { timeoutMs: -1 } }), WorkflowError);
});

it("allows authorized inspection and cancellation after the workflow definition is retired", async () => {
  const h = workHarness();
  const { run } = await h.service.submit(workPrincipal, workInput, "one");
  h.unregister();
  assert.equal((await h.service.get(workPrincipal, run.id)).id, run.id);
  assert.equal((await h.service.cancel(workPrincipal, run.id, run.revision)).status, "cancelled");
  assert.equal(h.calls(), 0);
});
