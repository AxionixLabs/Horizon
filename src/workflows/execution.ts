import type { WorkflowRegistry } from "./registry.js";
import type { ActionContext, ProposedAction, WorkAuthorizer, WorkRun, WorkflowDefinition } from "./types.js";
import { WorkflowError } from "./types.js";
import { authorize, interruptible, requestFor } from "./access.js";
import { hash, object } from "./validation.js";

export type SaveRun = (run: WorkRun) => Promise<WorkRun>;
export const actionKey = (run: WorkRun, index: number) => hash({ run: run.id, artifact: run.artifact!.hash, index });
export function validateActions(run: Pick<WorkRun, "artifact" | "mode">, definition: WorkflowDefinition, registry: WorkflowRegistry) {
  const actions = run.artifact!.actions;
  if ((run.mode === "draft" && actions.length) || (run.mode === "proposal" && !actions.length)) throw new WorkflowError("invalid_actions");
  const seen = new Set<string>();
  for (const action of actions) {
    if (!definition.allowedActions.includes(`${action.tool}@${action.version}`)) throw new WorkflowError("action_not_allowed", 403);
    const tool = registry.action(action.tool, action.version);
    try {
      if (hash(object(tool.parseArguments(structuredClone(action.arguments)))) !== hash(action.arguments)) throw new Error("changed_arguments");
    } catch { throw new WorkflowError("invalid_action_arguments"); }
    // Different actions may intentionally touch one target; exact duplicate actions cannot.
    const fingerprint = hash(action);
    if (seen.has(fingerprint)) throw new WorkflowError("duplicate_action");
    seen.add(fingerprint);
  }
}

export async function executeProposal(initial: WorkRun, definition: WorkflowDefinition, registry: WorkflowRegistry,
  access: WorkAuthorizer, save: SaveRun, signal: AbortSignal): Promise<WorkRun> {
  let run = initial;
  if (!run.artifact || !run.snapshot || run.approval?.artifactHash !== run.artifact.hash) throw new WorkflowError("approval_required", 409);
  if (run.snapshot.hash !== hash({ scope: run.snapshot.scope, facts: run.snapshot.facts, capturedAt: run.snapshot.capturedAt })
    || run.artifact.hash !== hash({ content: run.artifact.content, evidenceIds: run.artifact.evidenceIds, actions: run.artifact.actions, snapshotHash: run.snapshot.hash })) throw new WorkflowError("snapshot_integrity", 409);
  validateActions(run, definition, registry);
  const actions = run.artifact.actions;
  if (new Set(run.receipts.map(item => item.index)).size !== run.receipts.length || run.receipts.some(item => !Number.isInteger(item.index)
    || !actions[item.index] || item.key !== actionKey(run, item.index))) throw new WorkflowError("receipt_integrity", 409);
  const contextFor = async (action: ProposedAction): Promise<ActionContext> => {
    const tool = registry.action(action.tool, action.version);
    return { ...await authorize(access, run.approval!.by, "execute", { ...requestFor(run), action }, [...definition.permissions, ...tool.permissions], signal),
      idempotencyKey: actionKey(run, actions.indexOf(action)) };
  };
  // Recover a possibly completed external write by reading its receipt, never by replaying it.
  for (const receipt of run.receipts.filter(item => item.state !== "succeeded")) {
    const action = actions[receipt.index]!;
    const tool = registry.action(action.tool, action.version), context = await contextFor(action);
    const result = tool.reconcile ? await interruptible(tool.reconcile(structuredClone(action), context), signal) : undefined;
    if (result === undefined) throw new WorkflowError("action_outcome_unknown", 409);
    run = await save({ ...run, receipts: run.receipts.map(item => item.index === receipt.index ? { ...item, state: "succeeded", result: object(result) } : item) });
  }
  const remaining = actions.map((action, index) => ({ action, index })).filter(({ index }) => !run.receipts.some(item => item.index === index && item.state === "succeeded"));
  if (remaining.length) {
    const context = await authorize(access, run.approval!.by, "execute", requestFor(run), definition.permissions, signal);
    if (!await interruptible(definition.isCurrent(structuredClone(run.snapshot!), context), signal)) throw new WorkflowError("stale_snapshot", 409);
    // Preflight the whole remaining batch to avoid predictable partial application.
    for (const { action } of remaining) {
      const tool = registry.action(action.tool, action.version), actionContext = await contextFor(action);
      if (!await interruptible(tool.inspect(structuredClone(action), actionContext), signal)) throw new WorkflowError("stale_action", 409);
    }
  }
  for (const { action, index } of remaining) {
    const tool = registry.action(action.tool, action.version), context = await contextFor(action);
    if (!await interruptible(tool.inspect(structuredClone(action), context), signal)) throw new WorkflowError("stale_action", 409);
    signal.throwIfAborted();
    run = await save({ ...run, status: "executing", receipts: [...run.receipts, { index, key: context.idempotencyKey, state: "pending" }] });
    const result = await interruptible(Promise.resolve().then(() => { signal.throwIfAborted(); return tool.execute(structuredClone(action), context); }), signal);
    run = await save({ ...run, receipts: run.receipts.map(item => item.index === index ? { ...item, state: "succeeded", result: object(result) } : item) });
  }
  return save({ ...run, status: "succeeded" });
}
