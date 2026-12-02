import assert from "node:assert/strict";
import { it } from "node:test";
import type { ActionDefinition, ProposedAction, WorkRun } from "../../src/workflows/types.js";
import { WorkflowError } from "../../src/workflows/types.js";
import { object } from "../../src/workflows/validation.js";
import { actionKey } from "../../src/workflows/execution.js";
import { deferred, workAccess, workHarness, workInput, workOutput, workPrincipal, workResult, workflow } from "../helpers/workflow-fixture.js";

const action: ProposedAction = { tool: "fixture.update", version: "1", targetId: "record-1", expectedRevision: "r1", arguments: { value: 2 } };
function setup(options: { tool?: Partial<ActionDefinition>; actions?: ProposedAction[]; current?: () => boolean; access?: typeof workAccess } = {}) {
  const h = workHarness({ definition: workflow({ mode: "proposal", allowedActions: ["fixture.update@1"], isCurrent: async () => options.current?.() ?? true }),
    access: options.access, model: async () => workResult(JSON.stringify({ ...workOutput, actions: options.actions ?? [action] })) });
  let writes = 0;
  const keys: string[] = [];
  h.registry.registerAction({ id: "fixture.update", version: "1", description: "Update a synthetic record.", inputSchema: { type: "object" }, permissions: ["sample:write"],
    parseArguments: object, inspect: async () => true, execute: async (_action, context) => { writes++; keys.push(context.idempotencyKey); return { changed: true }; }, ...options.tool });
  return { ...h, writes: () => writes, keys };
}
async function proposal(h: ReturnType<typeof setup>) {
  await h.service.submit(workPrincipal, workInput, "one");
  const run = (await h.service.runNext())!;
  assert.equal(run.status, "awaiting-approval");
  return run;
}
async function approve(h: ReturnType<typeof setup>, run: WorkRun) { return h.service.approve(workPrincipal, run.id, run.revision, run.artifact!.hash); }

it("never executes while generating and binds a single approval to the exact proposal", async () => {
  const h = setup(), run = await proposal(h);
  assert.equal(h.writes(), 0);
  assert.equal(await h.service.runNext(), undefined);
  await assert.rejects(h.service.approve(workPrincipal, run.id, run.revision, "old-hash"), /stale_approval/);
  const approvals = await Promise.allSettled([approve(h, run), approve(h, run)]);
  assert.equal(approvals.filter(result => result.status === "fulfilled").length, 1);
  const executed = await h.service.runNext();
  assert.equal(executed?.status, "succeeded");
  assert.equal(executed?.receipts[0]?.state, "succeeded");
  assert.equal(executed?.receipts[0]?.key, h.keys[0]);
  assert.equal(h.writes(), 1);
  assert.equal(await h.service.runNext(), undefined);
  assert.equal(h.writes(), 1);
});

it("rejects unlisted actions, invalid arguments and duplicate side effects before approval", async () => {
  for (const actions of [[{ ...action, tool: "unlisted" }], [{ ...action, version: "2" }], [action, action]]) {
    const h = setup({ actions });
    await h.service.submit(workPrincipal, workInput, "one");
    const run = await h.service.runNext();
    assert.equal(run?.status, "failed");
    assert.equal(h.writes(), 0);
  }
  const invalid = setup({ tool: { parseArguments: () => ({ coerced: true }) } });
  await invalid.service.submit(workPrincipal, workInput, "one");
  assert.equal((await invalid.service.runNext())?.error, "invalid_action_arguments");
  assert.equal(invalid.writes(), 0);
});

it("rechecks source versions, target versions and current permissions before writing", async () => {
  for (const variant of ["snapshot", "target", "permission"] as const) {
    let allowed = true;
    const h = setup({ current: () => variant !== "snapshot" || allowed,
      tool: { inspect: async () => variant !== "target" || allowed },
      access: async (...args) => {
        const principal = await workAccess(...args);
        return !allowed && variant === "permission" ? { ...principal, permissions: ["sample:read"] } : principal;
      } });
    await approve(h, await proposal(h)); allowed = false;
    const run = await h.service.runNext();
    assert.equal(run?.status, "needs-review");
    assert.equal(h.writes(), 0);
  }
});

it("preflights the full batch and preserves partial receipts if a later write fails", async () => {
  const second = { ...action, targetId: "record-2" };
  const blocked = setup({ actions: [action, second], tool: { inspect: async item => item.targetId !== second.targetId } });
  await approve(blocked, await proposal(blocked));
  assert.equal((await blocked.service.runNext())?.error, "stale_action");
  assert.equal(blocked.writes(), 0);
  let count = 0;
  const h = setup({ actions: [action, second], tool: { execute: async item => {
    count++; if (item.targetId === second.targetId) throw new Error("private upstream credentials");
    return { changed: true };
  } } });
  await approve(h, await proposal(h));
  const run = await h.service.runNext();
  assert.equal(run?.status, "needs-review");
  assert.deepEqual(run?.receipts.map(receipt => receipt.state), ["succeeded", "unknown"]);
  assert.equal(run?.error, "workflow_failed");
  assert.equal(await h.service.runNext(), undefined);
  assert.equal(count, 2);
});

it("recovers an interrupted write using its durable receipt without replay", async () => {
  let receivedKey = "";
  const h = setup({ tool: { reconcile: async (_item, context) => { receivedKey = context.idempotencyKey; return { recovered: true }; } } });
  const approved = await approve(h, await proposal(h));
  await h.repository.replace({ ...approved, revision: approved.revision + 1, status: "executing", receipts: [{ index: 0, key: actionKey(approved, 0), state: "pending" }] }, approved.revision);
  const run = await h.service.runNext();
  assert.equal(run?.status, "succeeded");
  assert.deepEqual(run?.receipts[0]?.result, { recovered: true });
  assert.ok(receivedKey);
  assert.equal(h.writes(), 0);
});

it("does not retry a write when its durable receipt is missing", async () => {
  const h = setup({ tool: { reconcile: async () => undefined } });
  const approved = await approve(h, await proposal(h));
  await h.repository.replace({ ...approved, revision: approved.revision + 1, status: "executing", receipts: [{ index: 0, key: actionKey(approved, 0), state: "pending" }] }, approved.revision);
  const run = await h.service.runNext();
  assert.equal(run?.status, "needs-review");
  assert.equal(run?.error, "action_outcome_unknown");
  assert.equal(h.writes(), 0);
});

it("cancellation exposes possible effects and never continues a subsequent action", async () => {
  const entered = deferred<void>(), output = deferred<{ saved: boolean }>();
  let calls = 0;
  const h = setup({ actions: [action, { ...action, targetId: "record-2" }], tool: { execute: async () => { calls++; entered.resolve(); return output.promise; } } });
  const approved = await approve(h, await proposal(h));
  const pending = h.service.runNext(); await entered.promise;
  const current = (await h.repository.get(approved.id))!;
  const cancelled = await h.service.cancel(workPrincipal, current.id, current.revision);
  assert.equal(cancelled.executionMayHaveOccurred, true);
  output.resolve({ saved: true });
  assert.equal((await pending)?.status, "cancelled");
  assert.equal(calls, 1);
});

it("checks authorization again between actions", async () => {
  let writes = 0, allowed = true;
  const h = setup({ actions: [action, { ...action, targetId: "record-2" }], access: async (...args) => {
    if (args[1] === "execute" && !allowed) throw new WorkflowError("denied");
    return workAccess(...args);
  }, tool: { execute: async () => { writes++; allowed = false; return { saved: true }; } } });
  await approve(h, await proposal(h));
  const run = await h.service.runNext();
  assert.equal(run?.error, "access_denied");
  assert.equal(run?.receipts.length, 1);
  assert.equal(writes, 1);
});

it("rejects altered approved payloads and invalid receipt identities", async () => {
  for (const variant of ["artifact", "receipt"] as const) {
    const h = setup(), approved = await approve(h, await proposal(h));
    const changed = structuredClone(approved);
    changed.revision++;
    if (variant === "artifact") changed.artifact!.content.summary = "silently modified";
    else changed.receipts = [{ index: 99, key: "invalid", state: "pending" }];
    await h.repository.replace(changed, approved.revision);
    assert.equal((await h.service.runNext())?.error, variant === "artifact" ? "snapshot_integrity" : "receipt_integrity");
    assert.equal(h.writes(), 0);
  }
});

it("does not replay a successful action when storing its acknowledgement fails", async () => {
  const h = setup(), approved = await approve(h, await proposal(h));
  const replace = h.repository.replace.bind(h.repository);
  let failOnce = true;
  h.repository.replace = async (run, revision) => {
    if (failOnce && run.status === "executing" && run.receipts.some(receipt => receipt.state === "succeeded")) {
      failOnce = false; throw new Error("database interrupted after the business write");
    }
    return replace(run, revision);
  };
  const result = await h.service.runNext();
  assert.equal(result?.id, approved.id);
  assert.equal(result?.status, "needs-review");
  assert.equal(result?.receipts[0]?.state, "unknown");
  assert.equal(h.writes(), 1);
  assert.equal(await h.service.runNext(), undefined);
  assert.equal(h.writes(), 1);
});
