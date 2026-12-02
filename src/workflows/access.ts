import type { Identity, AccessRequest, WorkAuthorizer, WorkContext, WorkOperation, WorkRun, WorkflowDefinition } from "./types.js";
import { WorkflowError } from "./types.js";
import { hash } from "./validation.js";

export function definitionHash(definition: WorkflowDefinition) {
  return hash({ id: definition.id, version: definition.version, mode: definition.mode, instructions: definition.instructions,
    permissions: [...definition.permissions].sort(), allowedActions: [...definition.allowedActions].sort() });
}
export async function authorize(authorizer: WorkAuthorizer, identity: Identity, operation: WorkOperation, request: AccessRequest,
  permissions: readonly string[], signal: AbortSignal): Promise<WorkContext> {
  signal.throwIfAborted();
  let principal;
  try { principal = await interruptible(Promise.resolve().then(() => authorizer(structuredClone(identity), operation, structuredClone(request))), signal); }
  catch { throw new WorkflowError(signal.aborted ? "interrupted" : "access_denied", signal.aborted ? 409 : 403); }
  if (principal.id !== identity.id || principal.kind !== identity.kind || principal.passwordChangeRequired
    || permissions.some(permission => !principal.permissions.includes(permission))) throw new WorkflowError("access_denied", 403);
  signal.throwIfAborted();
  return { principal: structuredClone(principal), scope: structuredClone(request.scope), signal };
}
export function requestFor(run: WorkRun): AccessRequest { return { workflowId: run.workflowId, scope: run.scope, owner: run.owner }; }
export function interruptible<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new WorkflowError("interrupted", 409));
    operation.then(value => { signal.removeEventListener("abort", abort); resolve(value); }, error => { signal.removeEventListener("abort", abort); reject(error); });
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}
