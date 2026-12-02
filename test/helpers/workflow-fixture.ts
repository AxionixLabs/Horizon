import type { ApiPrincipal } from "../../src/core/http-routes.js";
import type { WorkFact, WorkflowDefinition, WorkScope, WorkModel, WorkAuthorizer } from "../../src/workflows/types.js";
import { WorkflowError } from "../../src/workflows/types.js";
import { WorkflowRegistry } from "../../src/workflows/registry.js";
import { InMemoryWorkflowRepository, type WorkflowRepository } from "../../src/workflows/repository.js";
import { WorkflowService, type WorkflowOptions } from "../../src/workflows/service.js";
import { object } from "../../src/workflows/validation.js";

export const workPrincipal: ApiPrincipal = { kind: "user", id: "account-1", roles: ["member"], groups: [], permissions: ["sample:read", "sample:write"] };
export const workScope: WorkScope = { subjectIds: ["person-1"], projectIds: ["project-1"], from: "2026-12-01T00:00:00.000Z", until: "2026-12-02T00:00:00.000Z" };
export function workFact(overrides: Partial<WorkFact> = {}): WorkFact {
  return { id: "fact-1", source: "fixture", sourceId: "change-1", revision: "r1", occurredAt: "2026-12-01T10:00:00.000Z",
    recordedAt: "2026-12-01T11:00:00.000Z", subjectIds: ["person-1"], actorId: "account-1", projectId: "project-1", data: { before: 60, after: 80 }, ...overrides };
}
export function workflow(overrides: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  return { id: "sample.draft", version: "1", mode: "draft", permissions: ["sample:read"], instructions: "Summarize supplied facts only.",
    parseInput: object, collect: async () => [workFact()], parseContent: object, isCurrent: async () => true, allowedActions: [], ...overrides };
}
export const workOutput = { content: { summary: "Recorded progress changed from 60 to 80." }, evidenceIds: ["fact-1"], actions: [] };

export const workInput = { workflowId: "sample.draft", version: "1", scope: workScope, input: {} };
export const workAccess: WorkAuthorizer = async (actor, _operation, request) => {
  if (actor.id !== workPrincipal.id || actor.kind !== "user" || request.scope.subjectIds.some(id => id !== "person-1")
    || request.scope.projectIds.some(id => id !== "project-1")) throw new WorkflowError("access_denied", 403);
  return structuredClone(workPrincipal);
};
export function workResult(text = JSON.stringify(workOutput)) { return { id: "model-test", model: "test-double", apiStyle: "responses" as const, text }; }
export function workHarness(options: { definition?: WorkflowDefinition; access?: WorkAuthorizer; model?: WorkModel; repository?: WorkflowRepository; settings?: Partial<WorkflowOptions>; now?: () => number } = {}) {
  const registry = new WorkflowRegistry(), repository = options.repository ?? new InMemoryWorkflowRepository();
  const definition = options.definition ?? workflow();
  const unregister = registry.register(definition);
  let calls = 0;
  const service = new WorkflowService(repository, registry, options.access ?? workAccess, async (...args) => { calls++; return options.model ? options.model(...args) : workResult(); }, options.settings, options.now);
  return { registry, repository, service, unregister, calls: () => calls };
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}
