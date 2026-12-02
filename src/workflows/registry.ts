import type { ActionDefinition, WorkflowDefinition } from "./types.js";
import { WorkflowError } from "./types.js";
import { id, object } from "./validation.js";

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export class WorkflowRegistry {
  private readonly workflows = new Map<string, WorkflowDefinition>();
  private readonly actions = new Map<string, ActionDefinition>();
  private key(name: string, version: string) {
    if (!/^[a-z][a-z0-9.-]*$/.test(id(name)) || !/^[a-zA-Z0-9.-]+$/.test(id(version))) throw new WorkflowError("invalid_definition");
    return JSON.stringify([name, version]);
  }
  register(definition: WorkflowDefinition): () => void {
    if (!["draft", "proposal"].includes(definition.mode) || !definition.instructions.trim()
      || definition.instructions.length > 12_000 || (definition.mode === "draft" && definition.allowedActions.length)) throw new WorkflowError("invalid_definition");
    if (definition.allowedActions.some(key => !/^[a-z][a-z0-9.-]*@[a-zA-Z0-9.-]+$/.test(key))
      || new Set(definition.allowedActions).size !== definition.allowedActions.length) throw new WorkflowError("invalid_definition");
    return this.add(this.workflows, definition, { ...definition, permissions: Object.freeze([...definition.permissions]), allowedActions: Object.freeze([...definition.allowedActions]) });
  }
  registerAction(definition: ActionDefinition): () => void {
    if (!definition.description.trim() || definition.description.length > 1000) throw new WorkflowError("invalid_definition");
    return this.add(this.actions, definition, { ...definition, inputSchema: freeze(object(definition.inputSchema)), permissions: Object.freeze([...definition.permissions]) });
  }
  private add<T extends { id: string; version: string }>(map: Map<string, T>, definition: T, copy: T) {
    const key = this.key(definition.id, definition.version);
    if (map.has(key)) throw new WorkflowError("duplicate_definition", 409);
    Object.freeze(copy);
    map.set(key, copy);
    return () => { if (map.get(key) === copy) map.delete(key); };
  }
  workflow(name: string, version: string) {
    const result = this.workflows.get(this.key(name, version));
    if (!result) throw new WorkflowError("workflow_unavailable", 404);
    return result;
  }
  action(name: string, version: string) {
    const result = this.actions.get(this.key(name, version));
    if (!result) throw new WorkflowError("action_unavailable", 404);
    return result;
  }
  status() { return { workflows: this.workflows.size, actions: this.actions.size }; }
  workflowIds() { return [...new Set([...this.workflows.values()].map(workflow => workflow.id))]; }
}
