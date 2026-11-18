import { randomBytes } from "node:crypto";
import type { ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { ReleaseTestingNotFoundError, ReleaseTestingService, ReleaseTestingValidationError } from "./service.js";
import { InMemoryReleaseTestingRepository } from "./repository.js";
import { renderReleaseTestingPage, renderReleaseTestingSettingsPage } from "./page.js";
import { TARGET_PLATFORM_IDS } from "./catalog.js";
import { WORKFLOW_STAGES, WORKFLOW_STATE_LABELS, type EvidenceRecord, type ReleaseTestingRepository, type SoftwareTarget, type TargetKind, type TargetPlatform, type WorkflowStage, type WorkflowState, type WorkflowStatus } from "./types.js";

type Json = Record<string, unknown>;

function object(value: unknown, name: string): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new ReleaseTestingValidationError(`${name} must be an object`);
  return value as Json;
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new ReleaseTestingValidationError(`${name} is required`);
  return value.trim();
}

function list(value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) throw new ReleaseTestingValidationError(`${name} must be a list of strings`);
  return value.map(item => String(item).trim());
}

function targetList(value: unknown): SoftwareTarget[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ReleaseTestingValidationError("targets must be an array");
  return value.map((item, index) => {
    const target = object(item, `targets[${index}]`);
    const kind = string(target.kind, `targets[${index}].kind`);
    const platform = string(target.platform, `targets[${index}].platform`);
    if (kind !== "app" && kind !== "pc") throw new ReleaseTestingValidationError("target kind is invalid");
    if (!(TARGET_PLATFORM_IDS as readonly string[]).includes(platform)) throw new ReleaseTestingValidationError("target platform is invalid");
    return { id: string(target.id, `targets[${index}].id`), name: string(target.name, `targets[${index}].name`), kind: kind as TargetKind, platform: platform as TargetPlatform, enabled: target.enabled !== false };
  });
}

function workflowStage(value: unknown): WorkflowStage | undefined {
  if (value === undefined) return undefined;
  const stages = WORKFLOW_STAGES.map(stage => stage.id);
  if (typeof value !== "string" || !stages.includes(value as WorkflowStage)) throw new ReleaseTestingValidationError("currentStage is invalid");
  return value as WorkflowStage;
}

function workflowState(value: unknown): WorkflowState | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !Object.hasOwn(WORKFLOW_STATE_LABELS, value)) throw new ReleaseTestingValidationError("currentState is invalid");
  return value as WorkflowState;
}

function workflowStatus(value: unknown): WorkflowStatus | undefined {
  if (value === undefined) return undefined;
  const statuses: WorkflowStatus[] = ["not-started", "on-track", "blocked", "awaiting-review", "completed"];
  if (typeof value !== "string" || !statuses.includes(value as WorkflowStatus)) throw new ReleaseTestingValidationError("status is invalid");
  return value as WorkflowStatus;
}

function api(operation: () => Promise<unknown>, successStatus = 200): Promise<ApiResponse> {
  return operation().then(body => ({ status: successStatus, body })).catch(error => {
    if (error instanceof ReleaseTestingNotFoundError) return { status: 404, body: { error: error.message } };
    if (error instanceof ReleaseTestingValidationError) return { status: 400, body: { error: error.message } };
    throw error;
  });
}

export function createReleaseTestingModule(repository: ReleaseTestingRepository = new InMemoryReleaseTestingRepository()): RelayModule {
  const service = new ReleaseTestingService(repository);
  return {
    name: "test-platform",
    register({ http, capabilities }) {
      const cleanups: Array<() => void> = [];
      cleanups.push(capabilities.register({ name: "test-management.board", description: "Read the test management platform board.", access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => service.board() }));
      cleanups.push(capabilities.register({ name: "test-management.project.create", description: "Create a hardware or software test project.", access: "action", inputSchema: { type: "object", required: ["name", "kind", "owner"], additionalProperties: false }, execute: input => { const value = object(input, "project"); return service.createProject({ name: string(value.name, "name"), kind: string(value.kind, "kind") as "hardware" | "software", owner: string(value.owner, "owner"), apps: list(value.apps, "apps"), targets: list(value.targets, "targets"), devices: list(value.devices, "devices") }); } }));
      cleanups.push(capabilities.register({ name: "test-management.task.create", description: "Create a test task under a project set.", access: "action", inputSchema: { type: "object", required: ["projectId", "title", "owner"], additionalProperties: false }, execute: input => { const value = object(input, "test task"); return service.createCandidate({ projectId: string(value.projectId, "projectId"), title: string(value.title, "title"), version: typeof value.version === "string" ? value.version : undefined, owner: string(value.owner, "owner"), linkedApps: list(value.linkedApps, "linkedApps"), linkedTargets: list(value.linkedTargets, "linkedTargets"), linkedDevices: list(value.linkedDevices, "linkedDevices") }); } }));
      cleanups.push(capabilities.register({ name: "test-management.targets.get", description: "Read the configurable software targets and platforms.", access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => repository.listTargets() }));
      cleanups.push(capabilities.register({ name: "test-management.targets.update", description: "Update the configurable APP and PC target catalog.", access: "action", inputSchema: { type: "object", required: ["targets"], additionalProperties: false }, execute: async input => { const value = object(input, "targets"); const targets = targetList(value.targets); if (!targets) throw new ReleaseTestingValidationError("targets is required"); await repository.saveTargets(targets); return targets; } }));
      cleanups.push(capabilities.register({ name: "test-management.task.advance", description: "Advance or block the current test task stage.", access: "action", inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string" }, targetId: { type: "string" }, note: { type: "string" }, status: { type: "string" } } }, execute: input => { const value = object(input, "advance"); return service.advanceCandidate(string(value.id, "id"), { targetId: typeof value.targetId === "string" ? value.targetId : undefined, note: typeof value.note === "string" ? value.note : undefined, status: value.status === "blocked" || value.status === "awaiting-review" || value.status === "on-track" ? value.status : undefined }); } }));
      cleanups.push(capabilities.register({ name: "test-management.project.reorder", description: "Persist the display order of project sets.", access: "action", inputSchema: { type: "object", required: ["ids"], additionalProperties: false }, execute: input => { const value = object(input, "project order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderProjects(ids); } }));
      cleanups.push(capabilities.register({ name: "test-management.task.reorder", description: "Persist the display order of tasks within a project set.", access: "action", inputSchema: { type: "object", required: ["projectId", "ids"], additionalProperties: false }, execute: input => { const value = object(input, "task order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderCandidates(string(value.projectId, "projectId"), ids); } }));
      cleanups.push(capabilities.register({
        name: "test-management.task.update",
        description: "Update a test task stage, status, assignees, apps, devices or blockers.",
        access: "action",
        inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: {
          id: { type: "string" }, title: { type: "string" }, version: { type: "string" }, owner: { type: "string" },
          currentStage: { type: "string" }, currentState: { type: "string" }, status: { type: "string" }, blockers: { type: "array" }, linkedApps: { type: "array" }, linkedTargets: { type: "array" }, linkedDevices: { type: "array" },
        } },
        execute: input => {
          const value = object(input, "test task");
          return service.updateCandidate(string(value.id, "id"), {
            title: typeof value.title === "string" ? value.title : undefined,
            version: typeof value.version === "string" ? value.version : undefined,
            owner: typeof value.owner === "string" ? value.owner : undefined,
            linkedApps: list(value.linkedApps, "linkedApps"), linkedTargets: list(value.linkedTargets, "linkedTargets"), linkedDevices: list(value.linkedDevices, "linkedDevices"),
            currentStage: workflowStage(value.currentStage), currentState: workflowState(value.currentState), status: workflowStatus(value.status), blockers: list(value.blockers, "blockers"),
          });
        },
      }));
      cleanups.push(capabilities.register({ name: "test-management.evidence.add", description: "Register evidence for a test task stage.", access: "action", inputSchema: { type: "object", required: ["id", "kind", "title"], additionalProperties: false }, execute: input => { const value = object(input, "evidence"); return service.addEvidence(string(value.id, "id"), { kind: string(value.kind, "kind") as EvidenceRecord["kind"], title: string(value.title, "title"), source: typeof value.source === "string" ? value.source : undefined }); } }));
      const pageMatch = (pathname: string) => pathname === "/management" ? {} : undefined;
      const boardMatch = (pathname: string) => pathname === "/api/v1/management/board" ? {} : undefined;
      cleanups.push(http.register({ id: "test-management.page", method: "GET", match: pageMatch, handle: async request => { const board = await service.board(); const settings = request.url.searchParams.get("view") === "settings"; const nonce = randomBytes(18).toString("base64url"); return { status: 200, contentType: "text/html" as const, contentSecurityPolicy: `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, body: settings ? renderReleaseTestingSettingsPage(board, nonce) : renderReleaseTestingPage(board, nonce) }; } }));
      cleanups.push(http.register({ id: "test-management.board", method: "GET", match: boardMatch, handle: () => api(() => service.board()) }));
      cleanups.push(http.register({ id: "test-management.project.create", method: "POST", match: pathname => pathname === "/api/v1/management/projects" ? {} : undefined, handle: request => api(() => { const value = object(request.body, "project"); return service.createProject({ name: string(value.name, "name"), kind: string(value.kind, "kind") as "hardware" | "software", owner: string(value.owner, "owner"), apps: list(value.apps, "apps"), targets: list(value.targets, "targets"), devices: list(value.devices, "devices") }); }, 201) }));
      cleanups.push(http.register({ id: "test-management.task.create", method: "POST", match: pathname => pathname === "/api/v1/management/tasks" ? {} : undefined, handle: request => api(() => { const value = object(request.body, "test task"); return service.createCandidate({ projectId: string(value.projectId, "projectId"), title: string(value.title, "title"), version: typeof value.version === "string" ? value.version : undefined, owner: string(value.owner, "owner"), linkedApps: list(value.linkedApps, "linkedApps"), linkedTargets: list(value.linkedTargets, "linkedTargets"), linkedDevices: list(value.linkedDevices, "linkedDevices") }); }, 201) }));
      cleanups.push(http.register({ id: "test-management.targets.get", method: "GET", match: pathname => pathname === "/api/v1/management/targets" ? {} : undefined, handle: () => api(() => repository.listTargets()) }));
      cleanups.push(http.register({ id: "test-management.targets.update", method: "PATCH", match: pathname => pathname === "/api/v1/management/targets" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "targets"); const targets = targetList(value.targets); if (!targets) throw new ReleaseTestingValidationError("targets is required"); await repository.saveTargets(targets); return targets; }) }));
      cleanups.push(http.register({ id: "test-management.targets.delete", method: "DELETE", match: pathname => { const match = /^\/api\/v1\/management\/targets\/([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (_request, params) => api(() => service.deleteTarget(params.id!)) }));
      cleanups.push(http.register({
        id: "test-management.task.update", method: "PATCH",
        match: pathname => { const match = /^\/api\/v1\/management\/tasks\/(?!order$)([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; },
        handle: request => api(async () => {
          const value = object(request.body, "test task");
          return service.updateCandidate(request.url.pathname.split("/").pop()!, {
            title: typeof value.title === "string" ? value.title : undefined,
            version: typeof value.version === "string" ? value.version : undefined,
            owner: typeof value.owner === "string" ? value.owner : undefined,
            linkedApps: list(value.linkedApps, "linkedApps"), linkedTargets: list(value.linkedTargets, "linkedTargets"), linkedDevices: list(value.linkedDevices, "linkedDevices"),
            currentStage: workflowStage(value.currentStage), currentState: workflowState(value.currentState), status: workflowStatus(value.status), blockers: list(value.blockers, "blockers"),
          });
        }),
      }));
      cleanups.push(http.register({ id: "test-management.task.advance", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/advance$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => api(() => { const value = object(request.body, "advance"); return service.advanceCandidate(params.id!, { targetId: typeof value.targetId === "string" ? value.targetId : undefined, note: typeof value.note === "string" ? value.note : undefined, status: value.status === "blocked" || value.status === "awaiting-review" || value.status === "on-track" ? value.status : undefined }); }) }));
      cleanups.push(http.register({ id: "test-management.project.reorder", method: "PATCH", match: pathname => pathname === "/api/v1/management/projects/order" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "project order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderProjects(ids); }) }));
      cleanups.push(http.register({ id: "test-management.task.reorder", method: "PATCH", match: pathname => pathname === "/api/v1/management/tasks/order" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "task order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderCandidates(string(value.projectId, "projectId"), ids); }) }));
      cleanups.push(http.register({ id: "test-management.evidence.add", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/evidence$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => api(() => { const value = object(request.body, "evidence"); return service.addEvidence(params.id!, { kind: string(value.kind, "kind") as EvidenceRecord["kind"], title: string(value.title, "title"), source: typeof value.source === "string" ? value.source : undefined }); }, 201) }));
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}
