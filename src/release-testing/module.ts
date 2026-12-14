import { randomUUID } from "node:crypto";
import { ApiRequestBodyError, type ApiResponse, type ApiRoute } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { CANDIDATE_UPDATE_FIELDS, ReleaseTestingAmbiguousPersonnelError, ReleaseTestingNotFoundError, ReleaseTestingService, ReleaseTestingValidationError } from "./service.js";
import { InMemoryReleaseTestingRepository } from "./repository.js";
import { TARGET_PLATFORM_IDS, TARGET_KIND_LABELS } from "./catalog.js";
import { parseTaskQuery, TaskQueryError } from "./task-catalog.js";
import { isProjectBusiness, PROJECT_BUSINESSES, type ProjectBusiness } from "./project-business.js";
import { TASK_TYPES, type ReleaseTestingRepository, type SoftwareTarget, type TargetKind, type TargetPlatform, type TaskType, type TestPriority, type WorkflowProgressStatus, type RequirementContent, type RequirementSourceKind, type PlatformSubmission, type PlatformTesting, type PlatformSelfTesting } from "./types.js";
import { MAX_TASK_BODY_BYTES, parseTaskCreate, TaskUploadInputError, type ParsedTaskCreate } from "./task-payload.js";
import { createDingTalkContactCandidateResolver, createDingTalkContactResolver, createDingTalkDirectoryResolver, type DingTalkDirectorySyncProgress } from "../integrations/dingtalk-contact-mcp.js";
import type { ReleaseTestingConfig } from "./config.js";
import type { ReleaseTestingServiceOptions } from "./service.js";
import { hasPermission } from "../security/types.js";
import { TaskAccessDeniedError } from "./task-permissions.js";
import { observeReleaseRepository } from "./observable-repository.js";

type Json = Record<string, unknown>;

function projectBusiness(value: unknown): ProjectBusiness | undefined {
  if (value === undefined) return undefined;
  if (!isProjectBusiness(value)) throw new ReleaseTestingValidationError("业务分类无效");
  return value;
}

function object(value: unknown, name: string): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new ReleaseTestingValidationError(`${name} must be an object`);
  return value as Json;
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new ReleaseTestingValidationError(`${name} is required`);
  return value.trim();
}

function optionalText(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new ReleaseTestingValidationError(`${name} must be a string`);
  return value.trim() || undefined;
}

function list(value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) throw new ReleaseTestingValidationError(`${name} must be a list of strings`);
  return value.map(item => String(item).trim());
}

function people(value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return list(value, name);
  if (typeof value !== "string") throw new ReleaseTestingValidationError(`${name} must be a list of strings`);
  const trimmed = value.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return list(parsed, name);
  } catch { /* comma separated form field */ }
  return trimmed.split(/[;,，；\n]/).map(item => item.trim()).filter(Boolean);
}

function priority(value: unknown): TestPriority | undefined {
  if (value === undefined || value === "") return undefined;
  if (value !== "P0" && value !== "P1" && value !== "P2" && value !== "P3") throw new ReleaseTestingValidationError("priority is invalid");
  return value;
}

function optionalLogo(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new ReleaseTestingValidationError("logoDataUrl must be a string or null");
  return value.trim();
}

function taskType(value: unknown): TaskType | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !TASK_TYPES.includes(value as TaskType)) throw new ReleaseTestingValidationError("taskType is invalid");
  return value as TaskType;
}

function dateField(value: unknown, name: string): string | undefined {
  if (value === undefined || value === "") return value;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ReleaseTestingValidationError(`${name}格式无效`);
  return value;
}

function validateTaskUpdate(value: Json, capability = false): void {
  if (value.title !== undefined && typeof value.title !== "string") throw new ReleaseTestingValidationError("任务名称必须是文本");
  if (value.priority !== undefined && !["P0", "P1", "P2", "P3"].includes(value.priority as string)) throw new ReleaseTestingValidationError("优先级无效");
  if (value.taskType !== undefined && (typeof value.taskType !== "string" || !TASK_TYPES.includes(value.taskType as TaskType))) throw new ReleaseTestingValidationError("任务类型无效");
  if (Object.keys(value).some(key => !(capability && key === "id") && !CANDIDATE_UPDATE_FIELDS.some(field => field === key))) {
    throw new ReleaseTestingValidationError("任务更新包含不支持的字段；请在平台详情内推进或使用超管阶段调整");
  }
}

function advanceInput(value: Json, capability = false) {
  if (Object.keys(value).some(key => !["expectedUpdatedAt", "targetId", "note", ...(capability ? ["id"] : [])].includes(key))) {
    throw new ReleaseTestingValidationError("推进请求包含不支持的字段；请在平台详情内推进");
  }
  return { expectedUpdatedAt: string(value.expectedUpdatedAt, "expectedUpdatedAt"), targetId: string(value.targetId, "targetId"), note: optionalText(value.note, "note") };
}

function taskInput(body: unknown) {
  const value = object(body, "test task") as Json & { attachment?: ParsedTaskCreate["attachment"] };
  if (Object.keys(value).some(key => !["projectId", "title", "owner", "assignees", "taskType", "testSupports", "developers", "priority", "plannedSubmitDate", "plannedCompletionDate", "actualCompletionDate", "linkedTargets", "attachment"].includes(key))) throw new ReleaseTestingValidationError("新建任务包含不支持的字段");
  const attachment = value.attachment;
  if (attachment) throw new ReleaseTestingValidationError("请先创建任务，再在任务详情上传提测单");
  return {
    projectId: string(value.projectId, "projectId"), title: string(value.title, "title"),
    assignees: value.assignees, owner: optionalText(value.owner, "owner"), taskType: taskType(value.taskType), testSupports: people(value.testSupports, "testSupports"), developers: people(value.developers, "developers"), priority: priority(value.priority),
    plannedSubmitDate: dateField(value.plannedSubmitDate, "预计提测日期"), plannedCompletionDate: dateField(value.plannedCompletionDate, "预计完成日期"), actualCompletionDate: dateField(value.actualCompletionDate, "实际完成日期"),
    linkedTargets: people(value.linkedTargets, "linkedTargets"),
  };
}

const taskBodyParser = {
  maxBytes: MAX_TASK_BODY_BYTES,
  async parse(body: Buffer, headers: Record<string, string | string[] | undefined>): Promise<unknown> {
    try { const parsed = await parseTaskCreate((async function* () { yield body; })(), headers); return { ...parsed.fields, ...(parsed.attachment ? { attachment: parsed.attachment } : {}) }; }
    catch (error) { throw taskBodyError(error); }
  },
  async parseStream(body: AsyncIterable<Uint8Array>, headers: Record<string, string | string[] | undefined>): Promise<unknown> {
    try { const parsed = await parseTaskCreate(body, headers); return { ...parsed.fields, ...(parsed.attachment ? { attachment: parsed.attachment } : {}) }; }
    catch (error) { throw taskBodyError(error); }
  },
};

function taskBodyError(error: unknown): ApiRequestBodyError {
  if (error instanceof ApiRequestBodyError) return error;
  if (error instanceof TaskUploadInputError) return new ApiRequestBodyError(error.message.includes("超过") ? 413 : 400, error.message);
  return new ApiRequestBodyError(400, "invalid test task upload body");
}

function targetList(value: unknown): SoftwareTarget[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ReleaseTestingValidationError("targets must be an array");
  return value.map((item, index) => {
    const target = object(item, `targets[${index}]`);
    const kind = string(target.kind, `targets[${index}].kind`);
    const platform = string(target.platform, `targets[${index}].platform`);
    if (!Object.hasOwn(TARGET_KIND_LABELS, kind)) throw new ReleaseTestingValidationError("target kind is invalid");
    if (!(TARGET_PLATFORM_IDS as readonly string[]).includes(platform)) throw new ReleaseTestingValidationError("target platform is invalid");
    return { id: string(target.id, `targets[${index}].id`), name: string(target.name, `targets[${index}].name`), kind: kind as TargetKind, platform: platform as TargetPlatform, enabled: target.enabled !== false };
  });
}

function requirementContent(value: unknown): RequirementContent | undefined {
  if (value === undefined) return undefined;
  const entry = object(value, "requirement");
  const source = entry.source;
  if (source !== "zentao" && source !== "text" && source !== "attachment" && source !== "chat" && source !== "oral" && source !== "none") throw new ReleaseTestingValidationError("requirement.source is invalid");
  return { source: source as RequirementSourceKind, ...(optionalText(entry.summary, "requirement.summary") ? { summary: optionalText(entry.summary, "requirement.summary") } : {}), ...(optionalText(entry.sourceUrl, "requirement.sourceUrl") ? { sourceUrl: optionalText(entry.sourceUrl, "requirement.sourceUrl") } : {}), ...(optionalText(entry.updatedAt, "requirement.updatedAt") ? { updatedAt: optionalText(entry.updatedAt, "requirement.updatedAt") } : {}) };
}

function workRecord<T>(value: unknown, name: string, parse: (entry: Json, key: string) => T): Record<string, T> | undefined {
  if (value === undefined) return undefined;
  const root = object(value, name);
  return Object.fromEntries(Object.entries(root).map(([key, item]) => [key, parse(object(item, `${name}.${key}`), key)]));
}

function platformSelfTesting(value: unknown): Record<string, PlatformSelfTesting> | undefined {
  return workRecord(value, "selfTesting", entry => {
    if (Object.keys(entry).some(key => !["content", "updatedAt"].includes(key))) throw new ReleaseTestingValidationError("自测内容包含不支持的字段");
    return { content: optionalText(entry.content, "selfTesting.content") };
  });
}

function platformSubmissions(value: unknown): Record<string, PlatformSubmission> | undefined {
  return workRecord(value, "submissions", entry => ({ ...(optionalText(entry.version, "submissions.version") ? { version: optionalText(entry.version, "submissions.version") } : {}), ...(optionalText(entry.build, "submissions.build") ? { build: optionalText(entry.build, "submissions.build") } : {}), ...(optionalText(entry.downloadUrl, "submissions.downloadUrl") ? { downloadUrl: optionalText(entry.downloadUrl, "submissions.downloadUrl") } : {}), ...(optionalText(entry.summary, "submissions.summary") ? { summary: optionalText(entry.summary, "submissions.summary") } : {}), ...(optionalText(entry.testFocus, "submissions.testFocus") ? { testFocus: optionalText(entry.testFocus, "submissions.testFocus") } : {}), ...(list(entry.compatibilityVersionIds, "submissions.compatibilityVersionIds") ? { compatibilityVersionIds: list(entry.compatibilityVersionIds, "submissions.compatibilityVersionIds") } : {}), ...(optionalText(entry.updatedAt, "submissions.updatedAt") ? { updatedAt: optionalText(entry.updatedAt, "submissions.updatedAt") } : {}) }));
}

function platformTesting(value: unknown): Record<string, PlatformTesting> | undefined {
  return workRecord(value, "testing", entry => {
    return {
      ...(optionalText(entry.content, "testing.content") ? { content: optionalText(entry.content, "testing.content") } : {}),
      ...(list(entry.compatibilityVersionIds, "testing.compatibilityVersionIds") ? { compatibilityVersionIds: list(entry.compatibilityVersionIds, "testing.compatibilityVersionIds") } : {}),
      ...(optionalText(entry.scope, "testing.scope") ? { scope: optionalText(entry.scope, "testing.scope") } : {}),
      ...(optionalText(entry.environment, "testing.environment") ? { environment: optionalText(entry.environment, "testing.environment") } : {}),
      ...(optionalText(entry.result, "testing.result") ? { result: optionalText(entry.result, "testing.result") } : {}),
      ...(optionalText(entry.issues, "testing.issues") ? { issues: optionalText(entry.issues, "testing.issues") } : {}),
      ...(optionalText(entry.updatedAt, "testing.updatedAt") ? { updatedAt: optionalText(entry.updatedAt, "testing.updatedAt") } : {}),
    };
  });
}

function progressPercent(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) throw new ReleaseTestingValidationError("进度比例必须是 0 至 100 的整数");
  return value;
}

function workflowProgressStatus(value: unknown): WorkflowProgressStatus | undefined {
  if (value === undefined) return undefined;
  if (value !== "in-progress" && value !== "blocked" && value !== "paused" && value !== "completed") throw new ReleaseTestingValidationError("progressStatus is invalid");
  return value;
}

function api(operation: () => Promise<unknown>, successStatus = 200): Promise<ApiResponse> {
  return Promise.resolve().then(operation).then(body => ({ status: successStatus, body })).catch(error => {
    if (error instanceof TaskAccessDeniedError) return { status: 403, body: { error: error.message } };
    if (error instanceof ReleaseTestingNotFoundError) return { status: 404, body: { error: error.message } };
    if (error instanceof ReleaseTestingAmbiguousPersonnelError) return { status: 409, body: { error: error.message, candidates: error.candidates } };
    if (error instanceof ReleaseTestingValidationError || error instanceof TaskQueryError) return { status: 400, body: { error: error.message } };
    throw error;
  });
}

export interface ReleaseTestingModuleOptions extends ReleaseTestingConfig, Pick<ReleaseTestingServiceOptions, "resolveDingTalkUserIds" | "resolveDingTalkUsers" | "syncDingTalkDirectory"> {}

export function createReleaseTestingModule(repository: ReleaseTestingRepository = new InMemoryReleaseTestingRepository(), options: ReleaseTestingModuleOptions = {}): RelayModule {
  const observable = observeReleaseRepository(repository);
  repository = observable;
  const service = new ReleaseTestingService(repository, {
    initialGalaxyProjectUrls: options.initialGalaxyProjectUrls,
    assignmentNotifications: options.assignmentNotifications,
    resolveDingTalkUserIds: options.resolveDingTalkUserIds
      ?? (options.contactMcpUrl ? createDingTalkContactResolver(options.contactMcpUrl) : undefined),
    resolveDingTalkUsers: options.resolveDingTalkUsers
      ?? (options.contactMcpUrl && !options.resolveDingTalkUserIds ? createDingTalkContactCandidateResolver(options.contactMcpUrl) : undefined),
    syncDingTalkDirectory: options.syncDingTalkDirectory
      ?? (options.contactMcpUrl ? createDingTalkDirectoryResolver(options.contactMcpUrl) : undefined),
  });
  return {
    name: "test-platform",
    register({ http, capabilities }) {
      const cleanups: Array<() => void> = [];
      cleanups.push(() => observable.changes.close());
      cleanups.push(http.register({ id: "test-management.events", method: "GET", access: "authenticated", requiredPermissions: ["management:read"],
        match: pathname => pathname === "/api/v1/management/events" ? {} : undefined,
        handle: request => ({ status: 200, contentType: "text/event-stream", body: observable.changes.stream(request.signal) }),
      }));
      const registerManagement = (route: ApiRoute): (() => void) => {
        const readOnly = route.method === "GET";
        const requiredPermissions = route.id.includes("project")
          ? (route.id.endsWith(".board") ? ["management:read"] : ["project:manage"])
          : route.id.includes("task.create") ? ["task:create"]
            : route.id.includes("task.delete") ? ["task:delete"]
              : route.id.includes("task.correct-stage") ? ["task:stage:correct"]
              : route.id.includes("task.advance") ? ["management:read"]
                : route.id.includes("task.reorder") ? ["task:reorder"]
                  : route.id.includes("task.update") ? ["management:read"]
                    : route.id.includes("task.archive") ? ["management:read"]
                    : route.id.includes("attachment.upload") ? ["management:read"]
                      : route.id.includes("attachment.download") ? ["management:read"]
                        : route.id.startsWith("test-management.personnel.") ? ["identity:manage"]
                        : route.id.includes("targets") || route.id.includes("compatibility")
                          ? (readOnly ? ["settings:read"] : ["settings:write"])
                          : readOnly ? ["management:read"] : ["settings:write"];
        return http.register({ ...route, access: "authenticated", requiredPermissions });
      };
      type PersonnelSyncJob = {
        id: string;
        status: "running" | "completed" | "failed";
        rootDepartment: string;
        phase: DingTalkDirectorySyncProgress["phase"];
        processed: number;
        total?: number;
        departmentCount?: number;
        result?: { total: number; added: number; updated: number; disabled: number; rootDepartment: string };
        error?: string;
      };
      const syncJobs = new Map<string, PersonnelSyncJob>();
      let activeSyncJobId: string | undefined;
      const startPersonnelSync = (rootDepartment: string): { jobId: string } => {
        if (activeSyncJobId) {
          const active = syncJobs.get(activeSyncJobId);
          if (active?.status === "running") return { jobId: active.id };
        }
        const job: PersonnelSyncJob = { id: randomUUID(), status: "running", rootDepartment, phase: "departments", processed: 0 };
        syncJobs.set(job.id, job);
        activeSyncJobId = job.id;
        void service.syncPersonnel(rootDepartment, progress => {
          const current = syncJobs.get(job.id);
          if (!current) return;
          current.phase = progress.phase;
          if (progress.processed !== undefined) current.processed = progress.processed;
          if (progress.total !== undefined) current.total = progress.total;
          if (progress.departmentCount !== undefined) current.departmentCount = progress.departmentCount;
        }).then(result => {
          job.status = "completed";
          job.processed = result.total;
          job.total = result.total;
          job.result = { total: result.total, added: result.added, updated: result.updated, disabled: result.disabled, rootDepartment: result.rootDepartment };
        }).catch(error => {
          job.status = "failed";
          job.error = error instanceof Error ? error.message : "钉钉组织架构同步失败，请稍后重试";
        }).finally(() => {
          if (activeSyncJobId === job.id) activeSyncJobId = undefined;
          setTimeout(() => syncJobs.delete(job.id), 10 * 60 * 1000).unref();
        });
        return { jobId: job.id };
      };
      cleanups.push(capabilities.register({ name: "test-management.board", description: "Read the test management platform board.", access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => service.board() }));
      cleanups.push(capabilities.register({ name: "test-management.project.create", description: "Create a project set for test tasks.", access: "action", inputSchema: { type: "object", required: ["name", "owner"], additionalProperties: false, properties: { name: { type: "string" }, owner: { type: "string" }, business: { type: "string", enum: PROJECT_BUSINESSES.map(item => item.id) }, logoDataUrl: { type: ["string", "null"] } } }, execute: input => { const value = object(input, "project"); return service.createProject({ name: string(value.name, "name"), owner: string(value.owner, "owner"), business: projectBusiness(value.business), apps: list(value.apps, "apps"), targets: list(value.targets, "targets"), logoDataUrl: optionalLogo(value.logoDataUrl) }); } }));
      cleanups.push(capabilities.register({ name: "test-management.project.rename", description: "Rename a project set and keep existing task references attached.", access: "action", inputSchema: { type: "object", required: ["id", "name"], additionalProperties: false, properties: { id: { type: "string" }, name: { type: "string" } } }, execute: input => { const value = object(input, "project"); return service.renameProject(string(value.id, "id"), string(value.name, "name")); } }));
      cleanups.push(capabilities.register({ name: "test-management.project.delete", description: "Delete an empty project set.", access: "action", inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string" } } }, execute: input => { const value = object(input, "project"); return service.deleteProject(string(value.id, "id")); } }));
      cleanups.push(capabilities.register({ name: "test-management.task.create", description: "Create a test task under a project set.", access: "action", inputSchema: { type: "object", required: ["projectId", "title"], additionalProperties: false, properties: { projectId: { type: "string" }, title: { type: "string" }, owner: { type: "string" }, taskType: { type: "string", enum: [...TASK_TYPES] } } }, execute: input => { const value = taskInput(input); return service.createCandidate(value); } }));
      cleanups.push(capabilities.register({ name: "test-management.targets.get", description: "Read the configurable test targets and platforms.", access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => repository.listTargets() }));
      cleanups.push(capabilities.register({ name: "test-management.targets.update", description: "Update the target catalog; newProjectBusiness classifies newly created projects only.", access: "action", inputSchema: { type: "object", required: ["targets"], additionalProperties: false, properties: { targets: { type: "array" }, newProjectBusiness: { type: "string", enum: PROJECT_BUSINESSES.map(item => item.id) } } }, execute: async input => { const value = object(input, "targets"); const targets = targetList(value.targets); if (!targets) throw new ReleaseTestingValidationError("targets is required"); return service.saveTargets(targets, projectBusiness(value.newProjectBusiness)); } }));
      cleanups.push(capabilities.register({ name: "test-management.compatibility.get", description: "Read the compatibility matrix used by platform test plans.", access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => service.listCompatibilityMatrix() }));
      cleanups.push(capabilities.register({ name: "test-management.personnel.get", description: "Read configured test personnel.", access: "read", inputSchema: { type: "object", additionalProperties: false }, execute: () => service.listPersonnel() }));
      cleanups.push(capabilities.register({ name: "test-management.personnel.sync", description: "Synchronize the complete DingTalk department tree into personnel settings.", access: "action", inputSchema: { type: "object", additionalProperties: false, properties: { rootDepartment: { type: "string" } } }, execute: input => { const value = object(input, "personnel sync"); return service.syncPersonnel(typeof value.rootDepartment === "string" ? value.rootDepartment : undefined); } }));
      cleanups.push(capabilities.register({ name: "test-management.personnel.refresh", description: "Refresh one configured person's DingTalk profile.", access: "action", inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string" }, rootDepartment: { type: "string" } } }, execute: input => { const value = object(input, "personnel refresh"); return service.refreshPersonnel(string(value.id, "id"), typeof value.rootDepartment === "string" ? value.rootDepartment : undefined); } }));
      cleanups.push(capabilities.register({ name: "test-management.personnel.create", description: "Add a personnel record after resolving a unique DingTalk user ID.", access: "action", inputSchema: { type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string" }, role: { type: "string", enum: ["tester", "developer"] }, userId: { type: "string" }, department: { type: "string" }, position: { type: "string" }, jobNumber: { type: "string" } } }, execute: input => { const value = object(input, "personnel"); const role = value.role === undefined ? undefined : value.role === "tester" || value.role === "developer" ? value.role : (() => { throw new ReleaseTestingValidationError("人员类型无效"); })(); return service.createPersonnel({ name: string(value.name, "name"), ...(role ? { role } : {}), ...(value.userId === undefined ? {} : { userId: string(value.userId, "userId") }), ...(value.department === undefined ? {} : { department: optionalText(value.department, "department") }), ...(value.position === undefined ? {} : { position: optionalText(value.position, "position") }), ...(value.jobNumber === undefined ? {} : { jobNumber: optionalText(value.jobNumber, "jobNumber") }) }); } }));
      cleanups.push(capabilities.register({ name: "test-management.personnel.delete", description: "Archive configured test personnel without removing historical identity.", access: "action", inputSchema: { type: "object", required: ["id"], additionalProperties: false }, execute: input => { const value = object(input, "personnel"); return service.deletePersonnel(string(value.id, "id")); } }));
      cleanups.push(capabilities.register({ name: "test-management.task.advance", description: "Advance one explicitly selected platform after its completion gate passes.", access: "action", inputSchema: { type: "object", required: ["id", "expectedUpdatedAt", "targetId"], additionalProperties: false, properties: { id: { type: "string" }, targetId: { type: "string" }, expectedUpdatedAt: { type: "string" }, note: { type: "string" } } }, execute: input => { const value = object(input, "advance"); return service.advanceCandidate(string(value.id, "id"), advanceInput(value, true)); } }));
      cleanups.push(capabilities.register({ name: "test-management.project.reorder", description: "Persist the display order of project sets.", access: "action", inputSchema: { type: "object", required: ["ids"], additionalProperties: false }, execute: input => { const value = object(input, "project order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderProjects(ids); } }));
      cleanups.push(capabilities.register({ name: "test-management.task.reorder", description: "Persist the display order of tasks within a project set.", access: "action", inputSchema: { type: "object", required: ["projectId", "ids"], additionalProperties: false }, execute: input => { const value = object(input, "task order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderCandidates(string(value.projectId, "projectId"), ids); } }));
      cleanups.push(capabilities.register({ name: "test-management.compatibility.toggle", description: "Enable or disable an official compatibility system or version.", access: "action", inputSchema: { type: "object", required: ["systemId", "enabled"], additionalProperties: false, properties: { systemId: { type: "string" }, versionId: { type: "string" }, enabled: { type: "boolean" } } }, execute: input => { const value = object(input, "compatibility"); if (typeof value.enabled !== "boolean") throw new ReleaseTestingValidationError("enabled is required"); return service.setCompatibilityEnabled(string(value.systemId, "systemId"), value.versionId === undefined ? undefined : string(value.versionId, "versionId"), value.enabled); } }));
      cleanups.push(capabilities.register({
        name: "test-management.task.update",
        description: "Update task content or the status of one platform. Stages advance only within an explicitly selected platform.",
        access: "action",
        inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: {
          id: { type: "string" }, expectedUpdatedAt: { type: "string" }, title: { type: "string" }, owner: { type: "string" }, taskType: { type: "string", enum: [...TASK_TYPES] },
          progressStatus: { type: "string" }, progressPercent: { type: "integer", minimum: 0, maximum: 100 }, blockers: { type: "array" }, targetId: { type: "string" }, linkedTargets: { type: "array" },
        } },
        execute: input => {
          const value = object(input, "test task");
          validateTaskUpdate(value, true);
          return service.updateCandidate(string(value.id, "id"), {
            title: typeof value.title === "string" ? value.title : undefined,
            assignees: value.assignees, owner: typeof value.owner === "string" ? value.owner : undefined, taskType: taskType(value.taskType),
            testSupports: people(value.testSupports, "testSupports"), developers: people(value.developers, "developers"), priority: priority(value.priority),
            plannedSubmitDate: dateField(value.plannedSubmitDate, "预计提测日期"), plannedCompletionDate: dateField(value.plannedCompletionDate, "预计完成日期"), actualCompletionDate: dateField(value.actualCompletionDate, "实际完成日期"),
            expectedUpdatedAt: optionalText(value.expectedUpdatedAt, "expectedUpdatedAt"), targetId: value.targetId === undefined ? undefined : string(value.targetId, "targetId"), linkedTargets: list(value.linkedTargets, "linkedTargets"),
            requirement: requirementContent(value.requirement), submissions: platformSubmissions(value.submissions), testing: platformTesting(value.testing), selfTesting: platformSelfTesting(value.selfTesting),
            progressStatus: workflowProgressStatus(value.progressStatus), progressPercent: progressPercent(value.progressPercent), blockers: list(value.blockers, "blockers"),
          });
        },
      }));
      const boardMatch = (pathname: string) => pathname === "/api/v1/management/board" ? {} : undefined;
      cleanups.push(registerManagement({ id: "test-management.board", method: "GET", match: boardMatch, handle: request => api(() => service.workspace(parseTaskQuery(request.url.searchParams), request.principal!)) }));
      cleanups.push(registerManagement({ id: "test-management.application-settings.update", method: "PATCH", match: pathname => pathname === "/api/v1/management/application-settings" ? {} : undefined, handle: request => api(() => service.saveApplicationSettings(request.body)) }));
      cleanups.push(registerManagement({ id: "test-management.defaults.update", method: "PATCH", match: pathname => {
        const match = /^\/api\/v1\/management\/task-defaults\/([^/]+)$/.exec(pathname);
        return match?.[1] ? { business: match[1] } : undefined;
      }, handle: (request, params) => api(() => {
        if (!isProjectBusiness(params.business)) throw new ReleaseTestingValidationError("业务分类无效");
        const value = object(request.body, "task defaults");
        if (Object.keys(value).some(key => key !== "relatedIds")) throw new ReleaseTestingValidationError("默认相关人配置包含不支持的字段");
        return service.saveTaskDefaultRelatedIds(params.business, value.relatedIds);
      }) }));
      cleanups.push(registerManagement({ id: "test-management.task.detail", method: "GET", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/(?!order$)([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (_request, params) => api(() => service.taskDetail(params.id!)) }));
      cleanups.push(registerManagement({ id: "test-management.task.archive", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/archive$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => api(() => {
        const value = object(request.body, "archive");
        if (typeof value.archived !== "boolean") throw new ReleaseTestingValidationError("归档状态无效");
        return service.archiveTask(params.id!, value.archived, string(value.expectedUpdatedAt, "expectedUpdatedAt"), request.principal!);
      }) }));
      cleanups.push(registerManagement({ id: "test-management.task.reorder.move", method: "PATCH", match: pathname => pathname === "/api/v1/management/tasks/move" ? {} : undefined, handle: request => api(() => {
        const value = object(request.body, "task move");
        if (value.placement !== "before" && value.placement !== "after" && value.placement !== "first" && value.placement !== "last") throw new ReleaseTestingValidationError("排序位置无效");
        return service.moveTask(value.projectId === "" || value.projectId === undefined ? "" : string(value.projectId, "projectId"), string(value.id, "id"), value.placement === "first" || value.placement === "last" ? "" : string(value.anchorId, "anchorId"), value.placement);
      }) }));
      cleanups.push(registerManagement({ id: "test-management.project.create", method: "POST", match: pathname => pathname === "/api/v1/management/projects" ? {} : undefined, handle: request => api(() => { const value = object(request.body, "project"); return service.createProject({ name: string(value.name, "name"), owner: string(value.owner, "owner"), business: projectBusiness(value.business), apps: list(value.apps, "apps"), targets: list(value.targets, "targets"), logoDataUrl: optionalLogo(value.logoDataUrl) }); }, 201) }));
      cleanups.push(registerManagement({ id: "test-management.project.rename", method: "PATCH", match: pathname => { const match = /^\/api\/v1\/management\/projects\/(?!order$)([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => api(() => { const value = object(request.body, "project"); const hasName = Object.hasOwn(value, "name"); const hasLogo = Object.hasOwn(value, "logoDataUrl"); const hasBusiness = Object.hasOwn(value, "business"); const hasPlanet = Object.hasOwn(value, "planet"); if (!hasName && !hasLogo && !hasBusiness && !hasPlanet) throw new ReleaseTestingValidationError("项目更新内容不能为空"); return service.updateProject(params.id!, { ...(hasName ? { name: string(value.name, "name") } : {}), ...(hasBusiness ? { business: projectBusiness(value.business) } : {}), ...(hasLogo ? { logoDataUrl: optionalLogo(value.logoDataUrl) } : {}), ...(hasPlanet ? { planet: value.planet, expectedUpdatedAt: string(value.expectedUpdatedAt, "expectedUpdatedAt") } : {}) }); }) }));
      cleanups.push(registerManagement({ id: "test-management.project.delete", method: "DELETE", match: pathname => { const match = /^\/api\/v1\/management\/projects\/(?!order$)([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (_request, params) => api(() => service.deleteProject(params.id!)) }));
      cleanups.push(registerManagement({ id: "test-management.task.create", method: "POST", match: pathname => pathname === "/api/v1/management/tasks" ? {} : undefined, bodyParser: taskBodyParser, handle: request => api(() => service.createCandidate(taskInput(request.body), request.principal!), 201) }));
      cleanups.push(registerManagement({ id: "test-management.task.attachment.upload", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/attachment$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, bodyParser: taskBodyParser, handle: (request, params) => api(async () => { const value = object(request.body, "attachment") as Json & { attachment?: ParsedTaskCreate["attachment"] }; const attachment = value.attachment; if (!attachment || !attachment.fileName || !Buffer.isBuffer(attachment.data) || !Number.isInteger(attachment.size)) throw new ReleaseTestingValidationError("提测单附件无效"); const category = value.category === undefined ? "submission" : value.category; if (category !== "requirement" && category !== "submission" && category !== "testing") throw new ReleaseTestingValidationError("附件归属页面无效"); const targetId = value.targetId === undefined ? undefined : string(value.targetId, "targetId"); if (Object.keys(value).some(key => !["attachment", "category", "targetId"].includes(key))) throw new ReleaseTestingValidationError("上传附件时不能填写其他字段"); return service.addAttachment(params.id!, attachment, category, targetId, request.principal!); }, 201) }));
      cleanups.push(registerManagement({ id: "test-management.targets.get", method: "GET", match: pathname => pathname === "/api/v1/management/targets" ? {} : undefined, handle: () => api(() => repository.listTargets()) }));
      cleanups.push(registerManagement({ id: "test-management.targets.update", method: "PATCH", match: pathname => pathname === "/api/v1/management/targets" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "targets"); const targets = targetList(value.targets); if (!targets) throw new ReleaseTestingValidationError("targets is required"); return service.saveTargets(targets, projectBusiness(value.newProjectBusiness)); }) }));
      cleanups.push(registerManagement({ id: "test-management.project.regression-scope", method: "PATCH", match: pathname => {
        const match = /^\/api\/v1\/management\/projects\/([^/]+)\/regression-scope$/.exec(pathname);
        return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined;
      }, handle: (request, params) => api(() => {
        const value = object(request.body, "regression scope");
        if (typeof value.content !== "string") throw new ReleaseTestingValidationError("通用回归范围须为文字");
        return service.updateProject(params.id!, { regressionScope: value.content });
      }) }));
      cleanups.push(registerManagement({ id: "test-management.compatibility.get", method: "GET", match: pathname => pathname === "/api/v1/management/compatibility-matrix" ? {} : undefined, handle: () => api(() => service.listCompatibilityMatrix()) }));
      cleanups.push(registerManagement({ id: "test-management.compatibility.toggle", method: "PATCH", match: pathname => pathname === "/api/v1/management/compatibility-matrix" ? {} : undefined, handle: request => api(() => { const value = object(request.body, "compatibility"); if (typeof value.enabled !== "boolean") throw new ReleaseTestingValidationError("enabled is required"); return service.setCompatibilityEnabled(string(value.systemId, "systemId"), value.versionId === undefined ? undefined : string(value.versionId, "versionId"), value.enabled); }) }));
      cleanups.push(registerManagement({ id: "test-management.targets.delete", method: "DELETE", match: pathname => { const match = /^\/api\/v1\/management\/targets\/([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (_request, params) => api(() => service.deleteTarget(params.id!)) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.get", method: "GET", match: pathname => pathname === "/api/v1/management/personnel" ? {} : undefined, handle: () => api(() => service.listPersonnel()) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.sync.status", method: "GET", match: pathname => { const match = /^\/api\/v1\/management\/personnel\/sync\/([^/]+)$/.exec(pathname); return match?.[1] ? { jobId: decodeURIComponent(match[1]) } : undefined; }, handle: (_request, params) => api(async () => { const job = syncJobs.get(params.jobId!); if (!job) throw new ReleaseTestingNotFoundError(params.jobId!); return job; }) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.sync", method: "POST", match: pathname => pathname === "/api/v1/management/personnel/sync" ? {} : undefined, handle: request => api(() => { const value = request.body === undefined ? {} : object(request.body, "personnel sync"); const rootDepartment = value.rootDepartment === undefined ? "智能信息化部" : string(value.rootDepartment, "rootDepartment"); return Promise.resolve(startPersonnelSync(rootDepartment)); }, 202) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.lookup", method: "GET", match: pathname => pathname === "/api/v1/management/personnel/lookup" ? {} : undefined, handle: request => api(async () => service.lookupPersonnel(string(request.url.searchParams.get("name"), "name"))) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.create", method: "POST", match: pathname => pathname === "/api/v1/management/personnel" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "personnel"); const role = value.role === undefined ? undefined : value.role === "tester" || value.role === "developer" ? value.role : (() => { throw new ReleaseTestingValidationError("人员类型无效"); })(); return service.createPersonnel({ name: string(value.name, "name"), ...(role ? { role } : {}), ...(value.userId === undefined ? {} : { userId: string(value.userId, "userId") }), ...(value.department === undefined ? {} : { department: optionalText(value.department, "department") }), ...(value.position === undefined ? {} : { position: optionalText(value.position, "position") }), ...(value.jobNumber === undefined ? {} : { jobNumber: optionalText(value.jobNumber, "jobNumber") }) }); }, 201) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.refresh", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/personnel\/([^/]+)\/refresh$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => api(() => { const value = request.body === undefined ? {} : object(request.body, "personnel refresh"); return service.refreshPersonnel(params.id!, value.rootDepartment === undefined ? undefined : string(value.rootDepartment, "rootDepartment")); }) }));
      cleanups.push(registerManagement({ id: "test-management.personnel.delete", method: "DELETE", match: pathname => { const match = /^\/api\/v1\/management\/personnel\/([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (_request, params) => api(async () => { await service.deletePersonnel(params.id!); return { ok: true }; }) }));
      cleanups.push(registerManagement({
        id: "test-management.task.update", method: "PATCH",
        match: pathname => { const match = /^\/api\/v1\/management\/tasks\/(?!order$)([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; },
        handle: (request, params) => {
          let value: Record<string, unknown>;
          try { value = object(request.body, "test task"); }
          catch { return { status: 400, body: { error: "任务内容必须是对象" } }; }
          try { validateTaskUpdate(value); }
          catch (error) { return { status: 400, body: { error: (error as Error).message } }; }
          return api(async () => {
          return service.updateCandidate(params.id!, {
            title: typeof value.title === "string" ? value.title : undefined,
            assignees: value.assignees, owner: typeof value.owner === "string" ? value.owner : undefined, taskType: taskType(value.taskType),
            testSupports: people(value.testSupports, "testSupports"), developers: people(value.developers, "developers"), priority: priority(value.priority),
            plannedSubmitDate: dateField(value.plannedSubmitDate, "预计提测日期"), plannedCompletionDate: dateField(value.plannedCompletionDate, "预计完成日期"), actualCompletionDate: dateField(value.actualCompletionDate, "实际完成日期"),
            expectedUpdatedAt: optionalText(value.expectedUpdatedAt, "expectedUpdatedAt"), targetId: value.targetId === undefined ? undefined : string(value.targetId, "targetId"), linkedTargets: list(value.linkedTargets, "linkedTargets"),
            requirement: requirementContent(value.requirement), submissions: platformSubmissions(value.submissions), testing: platformTesting(value.testing), selfTesting: platformSelfTesting(value.selfTesting),
            progressStatus: workflowProgressStatus(value.progressStatus), progressPercent: progressPercent(value.progressPercent), blockers: list(value.blockers, "blockers"),
          }, request.principal!);
          });
        },
      }));
      cleanups.push(registerManagement({ id: "test-management.task.delete", method: "DELETE",
        match: pathname => { const match = /^\/api\/v1\/management\/tasks\/(?!order$)([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; },
        handle: (_request, params) => api(async () => { await service.deleteCandidate(params.id!); return { ok: true }; }),
      }));
      cleanups.push(registerManagement({ id: "test-management.task.correct-stage", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/stage-correction$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => {
        if (request.principal?.kind !== "user" || !hasPermission(request.principal, "task:stage:correct")) return { status: 403, body: { error: "只有超级管理员可以调整平台阶段" } };
        const actor = request.principal;
        return api(() => {
          const value = object(request.body, "stage correction");
          if (Object.keys(value).some(key => !["expectedUpdatedAt", "targetId", "progress", "reason"].includes(key))) throw new ReleaseTestingValidationError("阶段调整包含不支持的字段");
          return service.correctCandidateStage(params.id!, { expectedUpdatedAt: string(value.expectedUpdatedAt, "expectedUpdatedAt"), targetId: string(value.targetId, "targetId"), progress: value.progress, reason: string(value.reason, "调整原因") }, actor);
        });
      } }));
      cleanups.push(registerManagement({ id: "test-management.task.advance", method: "POST", match: pathname => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/advance$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: (request, params) => api(() => { const value = object(request.body, "advance"); return service.advanceCandidate(params.id!, advanceInput(value), request.principal!); }) }));
      cleanups.push(registerManagement({ id: "test-management.project.reorder", method: "PATCH", match: pathname => pathname === "/api/v1/management/projects/order" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "project order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderProjects(ids); }) }));
      cleanups.push(registerManagement({ id: "test-management.task.reorder", method: "PATCH", match: pathname => pathname === "/api/v1/management/tasks/order" ? {} : undefined, handle: request => api(async () => { const value = object(request.body, "task order"); const ids = list(value.ids, "ids"); if (!ids) throw new ReleaseTestingValidationError("ids is required"); return service.reorderCandidates(string(value.projectId, "projectId"), ids); }) }));
      cleanups.push(registerManagement({ id: "test-management.task.attachment.download", method: "GET", match: pathname => { const match = /^\/api\/v1\/management\/task-attachments\/([^/]+)$/.exec(pathname); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; }, handle: async (_request, params) => {
        try {
          const attachment = await service.readAttachment(params.id!);
          return { status: 200, contentType: "application/octet-stream" as const, body: (async function* () { yield attachment.data; })(), headers: { "content-length": String(attachment.size), "content-disposition": `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`, "x-content-type-options": "nosniff" } };
        } catch (error) {
          if (error instanceof ReleaseTestingNotFoundError) return { status: 404, body: { error: error.message } };
          throw error;
        }
      } }));
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}
