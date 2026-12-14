import { recordAssignment } from "./assignment-notice.js";
import { recordTaskActivity } from "./task-activity.js";
import type { ReleaseTestingConfig } from "./config.js";
import { normalizeAssignees } from "./task-assignees.js";
import { availableTaskDefaults, availableDefaultRelatedIds } from "./task-defaults.js";
import { defaultTaskType } from "./task-types.js";
import { configuredApplicationSettings, updateApplicationSettings, ApplicationSettingsValidationError } from "./application-settings.js";
import { DEFAULT_TASK_QUERY, resolveTaskScope, taskOverview, taskSignal, type TaskDetailData, type TaskQuery, type TaskWorkspaceBoard } from "./task-catalog.js";
import { withDefaultCompatibility } from "./compatibility.js";
import { canAdvanceTaskStage, isTaskAdministrator, requireTaskOperator, taskOwnerIssue, TaskAccessDeniedError, type TaskActor } from "./task-permissions.js";
import { aggregatePlatformProgress, platformAdvanceState } from "./workflow.js";
import { nextWorkflowStage, profileAllowsStage, taskWorkflow, workflowProfile, type WorkflowProfile } from "./workflow-profiles.js";
import { scopedTaskFingerprint } from "./task-approval.js";
import { randomUUID } from "node:crypto";
import { PAUSED_REASON_REQUIRED } from "./workflow-labels.js";
import { canonicalProjectGroup } from "./catalog.js";
import { PROJECT_LOGO_CONFIG } from "./project-logos.js";
import { REGRESSION_SCOPE_MAX_LENGTH } from "./project-regression.js";
import { isProjectBusiness, projectCapacityError, type ProjectBusiness } from "./project-business.js";
import { createProjectPlanet, moveProjectPlanet, validateProjectPlanet, ProjectPlanetValidationError } from "./project-planet.js";
import { isCorrectableProgress, supportsProgressStatus, TASK_TYPES, WORKFLOW_STAGES, type CompatibilitySystem, type DeliveryProject, type PlatformProgress, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type TaskAttachment, type TaskAttachmentCategory, type TaskType, type WorkflowBoard, type WorkflowProgress, type WorkflowProgressStatus, type TestPriority, type PersonnelRole, type TestPersonnel, type PlatformSubmission, type PlatformTesting, type PlatformSelfTesting, type RequirementContent, type RequirementSourceKind } from "./types.js";
import type { DingTalkContactCandidate, DingTalkDirectorySnapshot, DingTalkDirectorySyncProgress } from "../integrations/dingtalk-contact-mcp.js";


function stageMap(currentProgress: WorkflowProgress, profile: WorkflowProfile): Record<WorkflowProgress, StageCheckpoint> {
  const ids = profile.stages.map(stage => stage.id);
  const index = ids.indexOf(currentProgress);
  return Object.fromEntries(ids.map((progress, progressIndex) => [progress, {
    status: progressIndex < index ? "passed" : progressIndex === index ? "in-progress" : "pending",
    evidenceCount: 0,
  }])) as Record<WorkflowProgress, StageCheckpoint>;
}

function platformProgressFrom(candidate: Pick<ReleaseCandidate, "currentProgress" | "releaseState" | "progressStatus" | "progressPercent" | "checkpoints" | "blockers" | "evidenceCount" | "updatedAt">): PlatformProgress {
  return { currentProgress: candidate.currentProgress, ...(candidate.releaseState ? { releaseState: candidate.releaseState } : {}), progressStatus: candidate.progressStatus, progressPercent: candidate.progressPercent ?? (candidate.progressStatus === "completed" ? 100 : 0), checkpoints: structuredClone(candidate.checkpoints), blockers: [...candidate.blockers], evidenceCount: candidate.evidenceCount, updatedAt: candidate.updatedAt };
}

/** Allocate a new first position while holding the shared task-order lock. */
function firstTaskRank(order: Array<{ sortOrder?: number }>): number {
  const first = order.reduce((minimum, task) => Math.min(minimum, task.sortOrder ?? 0), 0);
  const rank = first - Math.max(1024, Math.abs(first) * Number.EPSILON);
  if (!Number.isFinite(rank) || rank >= first) throw new ReleaseTestingValidationError("任务排序值超出范围，请调整任务顺序后重试");
  return rank;
}

function invalidatePendingRelease(candidate: ReleaseCandidate, timestamp: string, targetIds = candidate.linkedTargets): void {
  const entries = targetIds.flatMap(id => candidate.targetProgress?.[id] ?? []);
  for (const progress of entries) {
    if (progress.currentProgress !== "release-flow" || !["pending-release", "pending-signature"].includes(progress.releaseState ?? "")) continue;
    progress.releaseState = "report-preparation";
    delete progress.releaseReportId;
    progress.progressStatus = "in-progress"; progress.progressPercent = 0; progress.updatedAt = timestamp;
    progress.checkpoints["release-flow"].status = "in-progress";
    delete progress.checkpoints["release-flow"].decidedAt;
  }
}

type ProgressLike = Pick<ReleaseCandidate, "currentProgress" | "releaseState" | "progressStatus" | "progressPercent" | "checkpoints" | "blockers">;

function applyProgressChange(progress: ProgressLike, input: { progressStatus?: WorkflowProgressStatus; progressPercent?: number; blockers?: string[] }): void {
  const next = progress.currentProgress;
  if (!supportsProgressStatus(next)) {
    throw new ReleaseTestingValidationError("该阶段不适用进度状态或阻塞说明");
  }
  if (input.blockers !== undefined) progress.blockers = [...new Set(input.blockers.map(value => value.trim()).filter(Boolean))];
  const percent = input.progressPercent;
  if (percent !== undefined && (!Number.isInteger(percent) || percent < 0 || percent > 100)) throw new ReleaseTestingValidationError("进度比例必须是 0 至 100 的整数");
  if (input.progressStatus !== undefined && percent !== undefined && (input.progressStatus === "completed") !== (percent === 100)) {
    throw new ReleaseTestingValidationError("已完成状态与 100% 进度必须一致");
  }
  progress.progressPercent ??= progress.progressStatus === "completed" ? 100 : 0;
  if (input.progressStatus !== undefined) {
    progress.progressStatus = input.progressStatus;
    progress.progressPercent = input.progressStatus === "completed" ? 100 : Math.min(progress.progressPercent, 99);
  }
  if (percent !== undefined) {
    progress.progressPercent = percent;
    if (percent === 100) progress.progressStatus = "completed";
    else if (progress.progressStatus === "completed") progress.progressStatus = "in-progress";
  }
  if (progress.progressStatus === "paused" && !progress.blockers.length) throw new ReleaseTestingValidationError(PAUSED_REASON_REQUIRED);
  const current = progress.checkpoints[next];
  current.status = progress.progressStatus === "completed" ? "passed" : progress.progressStatus === "blocked" ? "blocked" : "in-progress";
  if (current.status === "passed") current.decidedAt ??= new Date().toISOString();
  else delete current.decidedAt;
}

function advanceProgress(progress: ProgressLike, input: { note?: string }, profile: WorkflowProfile): void {
  if (supportsProgressStatus(progress.currentProgress) && progress.progressStatus === "blocked") throw new ReleaseTestingValidationError("当前进度处于待修复，请先处理阻塞项");
  if (supportsProgressStatus(progress.currentProgress) && progress.progressStatus === "paused") throw new ReleaseTestingValidationError("当前任务已暂停，请先恢复任务");
  if (supportsProgressStatus(progress.currentProgress) && progress.progressStatus !== "completed") throw new ReleaseTestingValidationError("当前阶段尚未完成，请先标记为已完成");
  if (progress.currentProgress === "release-flow") {
    if (progress.releaseState !== "pending-release") throw new ReleaseTestingValidationError("测试报告尚未完成管理员或超管签发");
    const current = progress.checkpoints["release-flow"] ?? progress.checkpoints[progress.currentProgress];
    current.note = input.note?.trim() || current.note;
    current.decidedAt = new Date().toISOString();
    current.status = "passed";
    progress.releaseState = "launched";
    progress.progressStatus = "completed";
    progress.progressPercent = 100;
    return;
  }
  const current = progress.checkpoints[progress.currentProgress];
  current.note = input.note?.trim() || current.note;
  current.decidedAt = new Date().toISOString();
  current.status = "passed";
  progress.blockers = [];
  const nextProgress = nextWorkflowStage(profile, progress.currentProgress)?.id;
  if (!nextProgress) throw new ReleaseTestingValidationError("当前阶段没有可推进的下一步");
  progress.currentProgress = nextProgress;
  progress.releaseState = nextProgress === "release-flow" ? profile.reports ? "report-preparation" : "pending-release" : undefined;
  progress.progressStatus = "in-progress";
  progress.progressPercent = 0;
  progress.checkpoints[nextProgress] = { ...(progress.checkpoints[nextProgress] ?? { evidenceCount: 0 }), status: "in-progress" };
}

let lastTimestamp = 0;
function now(previous?: string): string {
  const timestamp = Math.max(Date.now(), lastTimestamp + 1, previous ? Date.parse(previous) + 1 : 0);
  lastTimestamp = timestamp;
  return new Date(timestamp).toISOString();
}

function cleanPeople(values: string[] | undefined): string[] { return [...new Set((values ?? []).map(value => value.trim()).filter(Boolean))]; }

function contactField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= 160 && !/[\r\n\u0000]/.test(normalized) ? normalized : undefined;
}

function normalizeContacts(candidates: DingTalkContactCandidate[]): DingTalkContactCandidate[] {
  return candidates.map(candidate => {
    if (!candidate || typeof candidate !== "object") return undefined;
    const userId = contactField(candidate.userId);
    if (!userId) return undefined;
    const name = contactField(candidate.name), department = contactField(candidate.department);
    const position = contactField(candidate.position), jobNumber = contactField(candidate.jobNumber);
    return { userId, ...(name ? { name } : {}), ...(department ? { department } : {}), ...(position ? { position } : {}), ...(jobNumber ? { jobNumber } : {}) };
  }).filter((candidate): candidate is DingTalkContactCandidate => Boolean(candidate))
    .filter((candidate, index, values) => values.findIndex(value => value.userId === candidate.userId) === index);
}

function validDate(value: string | undefined, label: string): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + "T00:00:00Z") : undefined;
  const normalized = parsed && !Number.isNaN(parsed.valueOf()) ? String(parsed.getUTCFullYear()).padStart(4, "0") + "-" + String(parsed.getUTCMonth() + 1).padStart(2, "0") + "-" + String(parsed.getUTCDate()).padStart(2, "0") : "";
  if (!parsed || normalized !== value) throw new ReleaseTestingValidationError(label + "格式无效");
  return value;
}

function validPriority(value: TestPriority | undefined): TestPriority { return value === "P0" || value === "P1" || value === "P2" || value === "P3" ? value : "P1"; }
function validTaskType(value: TaskType | undefined, business: ProjectBusiness): TaskType {
  if (value === undefined) return defaultTaskType(business);
  if (!TASK_TYPES.includes(value)) throw new ReleaseTestingValidationError("任务类型无效");
  return value;
}
function targetNames(ids: string[], catalog: SoftwareTarget[]): string[] { return [...new Set(ids.map(id => catalog.find(target => target.id === id)?.name).filter((value): value is string => Boolean(value)))]; }
function validTargets(ids: string[] | undefined, catalog: SoftwareTarget[]): string[] { const values = ids ?? []; const allowed = new Set(catalog.filter(target => target.enabled).map(target => target.id)); if (values.some(value => !allowed.has(value))) throw new ReleaseTestingValidationError("适配平台必须来自当前设置列表"); return [...new Set(values)]; }
const REQUIREMENT_SOURCES: RequirementSourceKind[] = ["zentao", "text", "attachment", "chat", "oral", "none"];
function cleanWorkText(value: string | undefined, label: string, max = 20_000): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (text.length > max) throw new ReleaseTestingValidationError(`${label}不能超过 ${max} 个字符`);
  return text || undefined;
}
function normalizeRequirement(value: RequirementContent | undefined): RequirementContent | undefined {
  if (!value) return undefined;
  if (!REQUIREMENT_SOURCES.includes(value.source)) throw new ReleaseTestingValidationError("需求依据类型无效");
  const summary = cleanWorkText(value.summary, "需求摘要");
  const sourceUrl = cleanWorkText(value.sourceUrl, "需求来源链接", 2_000);
  return { source: value.source, ...(summary ? { summary } : {}), ...(sourceUrl ? { sourceUrl } : {}), ...(value.updatedAt ? { updatedAt: value.updatedAt } : {}) };
}
function normalizeSubmissions(value: Record<string, PlatformSubmission> | undefined): Record<string, PlatformSubmission> | undefined {
  if (!value) return undefined;
  return Object.fromEntries(Object.entries(value).map(([targetId, item]) => [targetId, {
    ...(cleanWorkText(item.version, "版本号", 120) ? { version: cleanWorkText(item.version, "版本号", 120) } : {}),
    ...(cleanWorkText(item.build, "Build 号", 120) ? { build: cleanWorkText(item.build, "Build 号", 120) } : {}),
    ...(cleanWorkText(item.downloadUrl, "下载链接", 2_000) ? { downloadUrl: (() => { const url = cleanWorkText(item.downloadUrl, "下载链接", 2_000)!; let parsed: URL; try { parsed = new URL(url); } catch { throw new ReleaseTestingValidationError("蒲公英下载链接格式无效"); } if (parsed.protocol !== "https:" || !/(^|\.)pgyer\.com$/i.test(parsed.hostname)) throw new ReleaseTestingValidationError("请填写 HTTPS 蒲公英下载链接"); return url; })() } : {}),
    ...(cleanWorkText(item.summary, "变更摘要") ? { summary: cleanWorkText(item.summary, "变更摘要") } : {}),
    ...(cleanWorkText(item.testFocus, "测试重点") ? { testFocus: cleanWorkText(item.testFocus, "测试重点") } : {}),
    ...(item.compatibilityVersionIds ? { compatibilityVersionIds: [...new Set(item.compatibilityVersionIds.filter(Boolean))] } : {}),
    ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
  }]));
}
function normalizeTesting(value: Record<string, PlatformTesting> | undefined): Record<string, PlatformTesting> | undefined {
  if (!value) return undefined;
  return Object.fromEntries(Object.entries(value).map(([targetId, item]) => [targetId, {
    ...(cleanWorkText(item.content, "测试内容") ? { content: cleanWorkText(item.content, "测试内容") } : {}),
    ...(item.compatibilityVersionIds ? { compatibilityVersionIds: [...new Set(item.compatibilityVersionIds.filter(Boolean))] } : {}),
    ...(cleanWorkText(item.scope, "测试范围") ? { scope: cleanWorkText(item.scope, "测试范围") } : {}),
    ...(cleanWorkText(item.environment, "测试环境") ? { environment: cleanWorkText(item.environment, "测试环境") } : {}),
    ...(cleanWorkText(item.result, "测试结论") ? { result: cleanWorkText(item.result, "测试结论") } : {}),
    ...(cleanWorkText(item.issues, "缺陷与阻塞") ? { issues: cleanWorkText(item.issues, "缺陷与阻塞") } : {}),
    ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
  }]));
}
function sameValues(left: string[], right: string[]): boolean { return left.length === right.length && left.every((value, index) => value === right[index]); }
const MAX_PROJECT_LOGO_BYTES = 512 * 1024;
const PROJECT_LOGO_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
function normalizeProjectLogo(value: string | null | undefined): string | undefined {
  if (value === undefined || value === null || value.trim() === "") return undefined;
  const match = PROJECT_LOGO_DATA_URL.exec(value);
  if (!match) throw new ReleaseTestingValidationError("项目 LOGO 仅支持 PNG、JPG 或 WebP 图片");
  const payload = match[1] ?? "";
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  const bytes = Math.floor(payload.length * 3 / 4) - padding;
  if (bytes > MAX_PROJECT_LOGO_BYTES) throw new ReleaseTestingValidationError("项目 LOGO 不能超过 512KB");
  return value;
}

function defaultProjectLogoDataUrl(): string { return PROJECT_LOGO_CONFIG.generic; }

function newProjectId(name: string, projects: Iterable<DeliveryProject>): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-") || randomUUID();
  const base = `project-${slug}`, occupied = new Set(Array.from(projects, project => project.id));
  let id = base;
  while (occupied.has(id)) id = `${base}-${randomUUID()}`;
  return id;
}

export class ReleaseTestingNotFoundError extends Error { constructor(id: string) { super("release candidate '" + id + "' was not found"); this.name = "ReleaseTestingNotFoundError"; } }
export class ReleaseTestingValidationError extends Error { constructor(message: string) { super(message); this.name = "ReleaseTestingValidationError"; } }
export class ReleaseTestingAmbiguousPersonnelError extends ReleaseTestingValidationError {
  constructor(readonly candidates: DingTalkContactCandidate[]) {
    super("该姓名匹配到多个钉钉联系人，请在候选列表中选择正确的联系人");
    this.name = "ReleaseTestingAmbiguousPersonnelError";
  }
}

export interface ReleaseTestingServiceOptions {
  initialGalaxyProjectUrls?: ReleaseTestingConfig["initialGalaxyProjectUrls"];
  assignmentNotifications?: ReleaseTestingConfig["assignmentNotifications"];
  resolveDingTalkUserIds?: (name: string) => Promise<string[]>;
  resolveDingTalkUsers?: (name: string) => Promise<DingTalkContactCandidate[]>;
  syncDingTalkDirectory?: (rootDepartmentName: string, onProgress?: (progress: DingTalkDirectorySyncProgress) => void) => Promise<DingTalkDirectorySnapshot>;
}

type CandidateUpdate = { expectedUpdatedAt?: string; title?: string; owner?: string; assignees?: unknown; taskType?: TaskType; testSupports?: string[]; developers?: string[]; priority?: TestPriority; plannedSubmitDate?: string; plannedCompletionDate?: string; actualCompletionDate?: string; requirement?: RequirementContent; submissions?: Record<string, PlatformSubmission>; testing?: Record<string, PlatformTesting>; selfTesting?: Record<string, PlatformSelfTesting>; linkedTargets?: string[]; targetId?: string; progressStatus?: WorkflowProgressStatus; progressPercent?: number; blockers?: string[] };
export const CANDIDATE_UPDATE_FIELDS = ["expectedUpdatedAt", "title", "owner", "assignees", "taskType", "testSupports", "developers", "priority", "plannedSubmitDate", "plannedCompletionDate", "actualCompletionDate", "requirement", "submissions", "testing", "selfTesting", "linkedTargets", "targetId", "progressStatus", "progressPercent", "blockers"] as const satisfies ReadonlyArray<keyof CandidateUpdate>;

export class ReleaseTestingService {
  private async configuredProjects(): Promise<DeliveryProject[]> {
    const current = await this.repository.listProjects();
    if (current.every(project => project.planet)) return current;
    return this.repository.withProjectCatalogLock(async repository => {
      const projects = await repository.listProjects();
      for (const project of projects) {
        if (project.planet) continue;
        // Completing an existing record does not admit a new project into the system.
        project.planet = createProjectPlanet(project.id, project.business, projects);
        await repository.saveProject(project);
      }
      return projects;
    });
  }
  async workspace(query: TaskQuery = DEFAULT_TASK_QUERY, actor?: TaskActor): Promise<TaskWorkspaceBoard> {
    const [projects, targets, compatibilityMatrix, personnel, signals, taskDefaults] = await Promise.all([
      this.configuredProjects(), this.repository.listTargets(), this.repository.listCompatibilityMatrix(), this.repository.listPersonnel(), this.repository.listTaskSignals(), this.repository.getTaskDefaults(),
    ]);
    const scope = resolveTaskScope(query, projects, targets, personnel.filter(person => person.enabled && person.userId === actor?.personnelUserId).map(person => person.id), isTaskAdministrator(actor));
    const { items, ...taskPage } = await this.repository.queryTasks(scope);
    const attachmentCounts = await this.repository.countAttachments(items.map(task => task.id));
    items.forEach(task => { task.attachmentCount = attachmentCounts[task.id] ?? 0; });
    items.forEach(task => aggregatePlatformProgress(task, taskWorkflow(task, projects)));
    const current = signals.filter(task => !task.archived);
    return { stages: WORKFLOW_STAGES, projects, targets, compatibilityMatrix, personnel, taskDefaults: availableTaskDefaults(taskDefaults, personnel), applicationSettings: await configuredApplicationSettings(this.repository, projects, this.options.initialGalaxyProjectUrls), candidates: items, evidence: [], attachments: [],
      applicationTasks: await this.repository.latestProjectTasks(projects.filter(project => project.business === "productivity").map(project => project.id)),
      taskPage, taskQuery: { ...query, page: taskPage.page }, taskOverview: taskOverview(signals, projects),
      metrics: { activeCandidates: current.filter(task => !task.completed).length, blockedCandidates: current.filter(task => task.blocked).length,
        awaitingReview: current.filter(task => task.awaitingReview).length, readyToLaunch: current.filter(task => task.readyToLaunch).length } };
  }

  async taskDetail(id: string): Promise<TaskDetailData> {
    return this.repository.withCandidateLock(id, async repository => {
      const task = await repository.findCandidate(id);
      if (!task) throw new ReleaseTestingNotFoundError(id);
      aggregatePlatformProgress(task, taskWorkflow(task, await repository.listProjects()));
      const [evidence, attachments] = await Promise.all([repository.listEvidence(id), repository.listAttachments(id)]);
      return { task, evidence, attachments };
    });
  }

  async archiveTask(id: string, archived: boolean, revision: string, actor: TaskActor): Promise<ReleaseCandidate> {
    return this.repository.withCandidateLock(id, async repository => {
      const task = await repository.findCandidate(id);
      if (!task) throw new ReleaseTestingNotFoundError(id);
      if (!isTaskAdministrator(actor)) throw new TaskAccessDeniedError("仅管理员可以归档或恢复任务");
      if (!revision || revision !== task.updatedAt) throw new ReleaseTestingValidationError("任务已更新，请刷新后重试");
      if (archived && !taskSignal(task).completed) throw new ReleaseTestingValidationError("全部平台上线后才能归档任务");
      if (Boolean(task.archivedAt) === archived) return task;
      if (archived) task.archivedAt = now(); else delete task.archivedAt;
      task.updatedAt = now();
      await repository.saveCandidate(task);
      return task;
    });
  }

  async moveTask(projectId: string, id: string, anchorId: string, placement: "before" | "after" | "first" | "last"): Promise<{ ok: true }> {
    if (id === anchorId) throw new ReleaseTestingValidationError("不能将任务移动到自身");
    return this.repository.withTaskOrderLock(async repository => {
      const order = await repository.taskOrder();
      const scoped = order.filter(task => !projectId || task.projectId === projectId);
      if (!scoped.some(task => task.id === id) || (["before", "after"].includes(placement) && !scoped.some(task => task.id === anchorId))) throw new ReleaseTestingValidationError("排序任务不在当前范围内，或已被删除，请刷新后重试");
      if (placement === "first" || placement === "last") {
        anchorId = (placement === "first" ? scoped[0] : scoped.at(-1))!.id;
        if (anchorId === id) return { ok: true };
      }
      const remaining = order.filter(task => task.id !== id);
      const destination = remaining.findIndex(task => task.id === anchorId) + (placement === "after" || placement === "last" ? 1 : 0);
      const before = remaining[destination - 1]?.sortOrder, after = remaining[destination]?.sortOrder;
      const rank = before == null ? (after ?? 0) - 1024 : after == null ? before + 1024 : before + (after - before) / 2;
      const normalize = order.some(task => task.sortOrder == null) || !Number.isFinite(rank) || (before != null && rank <= before) || (after != null && rank >= after);
      remaining.splice(destination, 0, order.find(task => task.id === id)!);
      const writes = normalize ? remaining.map((task, index) => ({ id: task.id, rank: index * 1024 })) : [{ id, rank }];
      for (const write of writes) await repository.withCandidateLock(write.id, async locked => {
        const task = await locked.findCandidate(write.id);
        if (!task) throw new ReleaseTestingValidationError("任务列表已变化，请刷新后重试");
        task.sortOrder = write.rank;
        await locked.saveCandidate(task);
      });
      return { ok: true };
    });
  }
  async deleteCandidate(id: string): Promise<void> {
    return this.repository.withCandidateLock(id, async repository => {
      if (!await repository.findCandidate(id)) throw new ReleaseTestingNotFoundError(id);
      await repository.deleteCandidate(id);
    });
  }
  private projectsSynchronized = false;

  constructor(private readonly repository: ReleaseTestingRepository, private readonly options: ReleaseTestingServiceOptions = {}) {}

  async board(): Promise<WorkflowBoard> {
    const [candidates, evidence, attachments, targets, compatibilityMatrix, personnel, taskDefaults] = await Promise.all([this.repository.listCandidates(), this.repository.listEvidence(), this.repository.listAttachments(), this.repository.listTargets(), this.repository.listCompatibilityMatrix(), this.repository.listPersonnel(), this.repository.getTaskDefaults()]);
    let projects = await this.configuredProjects();
    if (projects.length) this.projectsSynchronized = true;
    if (!projects.length && !this.projectsSynchronized) {
      projects = await this.repository.withProjectCatalogLock(async repository => {
        const current = await repository.listProjects();
        return current.length ? current : this.syncProjectsFromTargets(await repository.listTargets(), "app", repository);
      });
      this.projectsSynchronized = true;
    }
    candidates.forEach(task => aggregatePlatformProgress(task, taskWorkflow(task, projects)));
    return { stages: WORKFLOW_STAGES, projects, candidates, evidence, attachments, targets, compatibilityMatrix,
      applicationTasks: await this.repository.latestProjectTasks(projects.filter(project => project.business === "productivity").map(project => project.id)), metrics: {
      activeCandidates: candidates.filter(candidate => !(candidate.currentProgress === "release-flow" && candidate.releaseState === "launched")).length,
      blockedCandidates: candidates.filter(candidate => candidate.progressStatus === "blocked").length,
      awaitingReview: candidates.filter(candidate => candidate.currentProgress === "release-flow" && candidate.releaseState === "pending-signature").length,
      readyToLaunch: candidates.filter(candidate => candidate.currentProgress === "release-flow" && candidate.releaseState === "pending-release").length,
    }, personnel, taskDefaults: availableTaskDefaults(taskDefaults, personnel), applicationSettings: await configuredApplicationSettings(this.repository, projects, this.options.initialGalaxyProjectUrls) };
  }

  async saveApplicationSettings(input: unknown) {
    try { return await updateApplicationSettings(this.repository, input); }
    catch (error) { if (error instanceof ApplicationSettingsValidationError) throw new ReleaseTestingValidationError(error.message); throw error; }
  }

  async listPersonnel(): Promise<TestPersonnel[]> { return this.repository.listPersonnel(); }

  async saveTaskDefaultRelatedIds(business: ProjectBusiness, input: unknown): Promise<{ relatedIds: string[] }> {
    if (!isProjectBusiness(business)) throw new ReleaseTestingValidationError("业务分类无效");
    const personnel = await this.repository.listPersonnel();
    const { assignees } = normalizeAssignees({ ownerId: "", supportIds: [], relatedIds: input }, personnel);
    await this.repository.saveTaskDefaultRelatedIds(business, assignees.relatedIds);
    return { relatedIds: assignees.relatedIds };
  }

  async syncPersonnel(rootDepartmentName = "智能信息化部", onProgress?: (progress: DingTalkDirectorySyncProgress) => void): Promise<import("./types.js").PersonnelSyncResult> {
    if (!this.options.syncDingTalkDirectory) throw new ReleaseTestingValidationError("未配置钉钉组织架构同步服务");
    let snapshot: DingTalkDirectorySnapshot;
    try { snapshot = await this.options.syncDingTalkDirectory(rootDepartmentName, onProgress); }
    catch { throw new ReleaseTestingValidationError("钉钉组织架构同步失败，请稍后重试"); }
    if (!snapshot.members.length) throw new ReleaseTestingValidationError("钉钉组织架构没有可同步的成员");
    return this.repository.withPersonnelLock(async repository => {
      const current = await repository.listPersonnel();
      const byUserId = new Map(current.map(person => [person.userId, person]));
      const timestamp = now();
      const syncedIds = new Set(snapshot.members.map(member => member.userId));
      let added = 0, updated = 0;
      const synced = snapshot.members.map((member, index) => {
        const previous = byUserId.get(member.userId);
        if (previous) updated += 1;
        else added += 1;
        return {
          ...(previous ?? { id: randomUUID(), enabled: true, sortOrder: current.length + index, createdAt: timestamp }),
          name: member.name.trim(),
          userId: member.userId,
          ...(member.department ? { department: member.department } : {}),
          ...(member.departmentPath?.length ? { departmentPath: [...member.departmentPath] } : {}),
          ...(member.departmentId ? { departmentId: member.departmentId } : {}),
          ...(member.position ? { position: member.position } : {}),
          ...(member.jobNumber ? { jobNumber: member.jobNumber } : {}),
          enabled: true,
          directoryRoot: snapshot.rootDepartment,
          departedAt: undefined,
          archivedAt: undefined,
          updatedAt: timestamp,
        };
      });
      let disabled = 0;
      const stale = current.filter(person => !syncedIds.has(person.userId)).map(person => {
        if ((person.directoryRoot ?? person.departmentPath?.[0]) !== snapshot.rootDepartment || person.archivedAt || person.departedAt) return person;
        if (person.enabled) disabled += 1;
        return { ...person, directoryRoot: snapshot.rootDepartment, enabled: false, departedAt: timestamp, updatedAt: timestamp };
      });
      const personnel = [...synced, ...stale];
      await repository.savePersonnel(personnel);
      return { personnel, rootDepartment: snapshot.rootDepartment, total: snapshot.members.length, added, updated, disabled };
    });
  }

  async refreshPersonnel(id: string, rootDepartmentName = "智能信息化部"): Promise<TestPersonnel> {
    if (!this.options.syncDingTalkDirectory) throw new ReleaseTestingValidationError("未配置钉钉组织架构同步服务");
    let snapshot: DingTalkDirectorySnapshot;
    try { snapshot = await this.options.syncDingTalkDirectory(rootDepartmentName); }
    catch { throw new ReleaseTestingValidationError("钉钉联系人刷新失败，请稍后重试"); }
    return this.repository.withPersonnelLock(async repository => {
      const current = await repository.listPersonnel();
      const person = current.find(item => item.id === id);
      if (!person) throw new ReleaseTestingNotFoundError(id);
      const member = snapshot.members.find(item => item.userId === person.userId);
      if (!member) {
        if (!snapshot.members.length || (person.directoryRoot ?? person.departmentPath?.[0]) !== snapshot.rootDepartment) throw new ReleaseTestingValidationError("该人员不在本次同步范围，未修改状态");
        if (person.archivedAt || person.departedAt) return person;
        const timestamp = now();
        const departed = { ...person, enabled: false, directoryRoot: snapshot.rootDepartment, departedAt: timestamp, updatedAt: timestamp };
        await repository.savePersonnel(current.map(item => item.id === id ? departed : item));
        return departed;
      }
      const updated: TestPersonnel = {
        ...person,
        name: member.name.trim(),
        userId: member.userId,
        ...(member.department ? { department: member.department } : {}),
        ...(member.departmentPath?.length ? { departmentPath: [...member.departmentPath] } : {}),
        ...(member.departmentId ? { departmentId: member.departmentId } : {}),
        ...(member.position ? { position: member.position } : {}),
        ...(member.jobNumber ? { jobNumber: member.jobNumber } : {}),
        enabled: true,
        directoryRoot: snapshot.rootDepartment,
        departedAt: undefined,
        archivedAt: undefined,
        updatedAt: now(),
      };
      await repository.savePersonnel(current.map(item => item.id === id ? updated : item));
      return updated;
    });
  }

  async listCompatibilityMatrix(): Promise<CompatibilitySystem[]> { return this.repository.listCompatibilityMatrix(); }

  async setCompatibilityEnabled(systemId: string, versionId: string | undefined, enabled: boolean): Promise<CompatibilitySystem[]> {
    const matrix = await this.repository.listCompatibilityMatrix();
    const system = matrix.find(item => item.id === systemId);
    if (!system) throw new ReleaseTestingValidationError("兼容系统不存在");
    if (versionId) {
      const version = system.versions.find(item => item.id === versionId);
      if (!version) throw new ReleaseTestingValidationError("兼容版本不存在");
      version.enabled = enabled;
    } else system.enabled = enabled;
    await this.repository.saveCompatibilityMatrix(matrix);
    return matrix;
  }

  async lookupPersonnel(input: string): Promise<DingTalkContactCandidate[]> {
    const name = input.trim();
    if (!name || name.length > 100) throw new ReleaseTestingValidationError("请输入有效的人员姓名");
    if (!this.options.resolveDingTalkUsers && !this.options.resolveDingTalkUserIds) throw new ReleaseTestingValidationError("未配置钉钉联系人查询服务");
    let candidates: DingTalkContactCandidate[];
    try {
      candidates = this.options.resolveDingTalkUsers
        ? await this.options.resolveDingTalkUsers(name)
        : (await this.options.resolveDingTalkUserIds!(name)).map(userId => ({ userId }));
    } catch { throw new ReleaseTestingValidationError("钉钉联系人查询失败，暂时无法新增人员"); }
    return normalizeContacts(candidates);
  }

  async createPersonnel(input: { name: string; role?: PersonnelRole; userId?: string; department?: string; position?: string; jobNumber?: string }): Promise<TestPersonnel> {
    const name = input.name?.trim();
    if (!name) throw new ReleaseTestingValidationError("人员姓名不能为空");
    if (input.role !== undefined && input.role !== "tester" && input.role !== "developer") throw new ReleaseTestingValidationError("人员类型无效");
    const selectedUserId = input.userId?.trim();
    if (selectedUserId && (selectedUserId.length > 160 || /[\r\n\u0000]/.test(selectedUserId))) {
      throw new ReleaseTestingValidationError("钉钉 userId 格式无效");
    }
    let candidates: DingTalkContactCandidate[];
    if (selectedUserId) {
      candidates = [{ userId: selectedUserId, name, department: input.department, position: input.position, jobNumber: input.jobNumber }];
    } else {
      candidates = await this.lookupPersonnel(name);
    }
    const uniqueCandidates = normalizeContacts(candidates);
    if (uniqueCandidates.length === 0) throw new ReleaseTestingValidationError("未查询到该姓名对应的钉钉联系人");
    if (uniqueCandidates.length > 1) throw new ReleaseTestingAmbiguousPersonnelError(uniqueCandidates);
    const contact = uniqueCandidates[0]!;
    const uniqueIds = [contact.userId];
    return this.repository.withPersonnelLock(async repository => {
      const personnel = await repository.listPersonnel();
      if (personnel.some(value => value.userId === uniqueIds[0])) {
        throw new ReleaseTestingValidationError("该人员已存在");
      }
      const timestamp = now();
      const person: TestPersonnel = { id: randomUUID(), name, ...(input.role ? { role: input.role } : {}), userId: uniqueIds[0]!, ...(contact.department ? { department: contact.department } : {}), ...(contact.position ? { position: contact.position } : {}), ...(contact.jobNumber ? { jobNumber: contact.jobNumber } : {}), enabled: true, sortOrder: personnel.length, createdAt: timestamp, updatedAt: timestamp };
      await repository.savePersonnel([...personnel, person]);
      return person;
    });
  }

  /** Legacy DELETE is deliberately non-destructive: cross-module identity references must survive. */
  async deletePersonnel(id: string): Promise<void> {
    await this.repository.withPersonnelLock(async repository => {
      const personnel = await repository.listPersonnel();
      const person = personnel.find(value => value.id === id);
      if (!person) throw new ReleaseTestingValidationError("人员不存在");
      if (person.archivedAt) return;
      const timestamp = now();
      await repository.savePersonnel(personnel.map(value => value.id === id ? { ...value, enabled: false, archivedAt: timestamp, updatedAt: timestamp } : value));
    });
  }

  async saveTargets(targets: SoftwareTarget[], newProjectBusiness: ProjectBusiness = "app"): Promise<SoftwareTarget[]> {
    if (!isProjectBusiness(newProjectBusiness)) throw new ReleaseTestingValidationError("业务分类无效");
    await this.repository.withProjectCatalogLock(async repository => {
      await repository.saveTargets(targets);
      await this.syncProjectsFromTargets(targets, newProjectBusiness, repository);
    });
    this.projectsSynchronized = true;
    return targets;
  }

  private async syncProjectsFromTargets(targets: SoftwareTarget[], business: ProjectBusiness, repository: ReleaseTestingRepository): Promise<DeliveryProject[]> {
    const projects = await repository.listProjects();
    const groups = new Map<string, SoftwareTarget[]>();
    for (const target of targets) {
      const name = canonicalProjectGroup(target.name);
      const group = groups.get(name) ?? [];
      group.push(target);
      groups.set(name, group);
    }
    const byName = new Map(projects.map(project => [canonicalProjectGroup(project.name), project]));
    const byTargetId = new Map<string, DeliveryProject>();
    for (const project of projects) for (const targetId of project.targets) byTargetId.set(targetId, project);
    let nextSortOrder = projects.reduce((max, project) => Math.max(max, project.sortOrder ?? -1), -1) + 1;
    for (const [name, group] of groups) {
      const targetIds = group.filter(target => target.enabled).map(target => target.id);
      const apps = targetNames(targetIds, targets);
      const existing = byName.get(name) ?? group.map(target => byTargetId.get(target.id)).find((project): project is DeliveryProject => Boolean(project));
      if (existing) {
        const nextName = byName.get(name) ? name : existing.name;
        if (!sameValues(existing.targets, targetIds) || !sameValues(existing.apps, apps) || existing.name !== nextName) {
          existing.name = nextName;
          existing.targets = targetIds;
          existing.apps = apps;
          existing.updatedAt = now();
          await repository.saveProject(existing);
        }
        continue;
      }
      const capacityError = projectCapacityError([...byName.values()], business);
      if (capacityError) throw new ReleaseTestingValidationError(capacityError);
      const id = newProjectId(name, byName.values());
      const timestamp = now();
      const project: DeliveryProject = { id, name, business, owner: "未设置", apps, targets: targetIds, logoDataUrl: defaultProjectLogoDataUrl(), status: "active", sortOrder: nextSortOrder++, createdAt: timestamp, updatedAt: timestamp };
      project.planet = createProjectPlanet(id, business, [...byName.values()]);
      await repository.saveProject(project);
      byName.set(name, project);
    }
    return repository.listProjects();
  }

  async createProject(input: { name: string; owner: string; business?: ProjectBusiness; apps?: string[]; targets?: string[]; logoDataUrl?: string | null }): Promise<DeliveryProject> {
    return this.repository.withProjectCatalogLock(async repository => {
      if (!input.name?.trim() || !input.owner?.trim()) throw new ReleaseTestingValidationError("项目名称和负责人不能为空");
      const business = input.business === undefined ? "app" : input.business;
      if (!isProjectBusiness(business)) throw new ReleaseTestingValidationError("业务分类无效");
      const catalog = await repository.listTargets();
      const targetIds = input.targets ?? catalog.filter(target => input.apps?.includes(target.name)).map(target => target.id);
      const existingProjects = await repository.listProjects();
      const timestamp = now();
      const name = canonicalProjectGroup(input.name);
      if (existingProjects.some(project => project.name === name)) throw new ReleaseTestingValidationError("项目集已存在，请直接创建测试任务");
      const capacityError = projectCapacityError(existingProjects, business);
      if (capacityError) throw new ReleaseTestingValidationError(capacityError);
      const id = newProjectId(name, existingProjects);
      const logoDataUrl = normalizeProjectLogo(input.logoDataUrl) ?? defaultProjectLogoDataUrl();
      const project: DeliveryProject = { id, name, business, owner: input.owner.trim(), apps: targetNames(validTargets(targetIds, catalog), catalog), targets: validTargets(targetIds, catalog), logoDataUrl, status: "active", sortOrder: existingProjects.length, createdAt: timestamp, updatedAt: timestamp };
      project.planet = createProjectPlanet(project.id, business, existingProjects);
      await repository.saveProject(project); return project;
    });
  }

  async deleteTarget(id: string): Promise<SoftwareTarget[]> { const targets = await this.repository.listTargets(); if (!targets.some(target => target.id === id)) throw new ReleaseTestingValidationError("适配对象不存在"); return this.saveTargets(targets.filter(target => target.id !== id)); }

  async createCandidate(input: { projectId: string; title: string; owner?: string; assignees?: unknown; taskType?: TaskType; testSupports?: string[]; developers?: string[]; priority?: TestPriority; plannedSubmitDate?: string; plannedCompletionDate?: string; actualCompletionDate?: string; linkedTargets?: string[] }, actor?: TaskActor): Promise<ReleaseCandidate> {
    const projects = await this.repository.listProjects(); const project = projects.find(item => item.id === input.projectId); if (!project) throw new ReleaseTestingValidationError("项目不存在"); if (!input.title?.trim()) throw new ReleaseTestingValidationError("任务标题不能为空");
    const plannedSubmitDate = validDate(input.plannedSubmitDate, "预计提测日期"); const plannedCompletionDate = validDate(input.plannedCompletionDate, "预计完成日期"); const actualCompletionDate = validDate(input.actualCompletionDate, "实际完成日期");
    const catalog = await this.repository.listTargets();
    const projectTargets = project.targets ?? [];
    const targetIds = input.linkedTargets ?? projectTargets;
    if (targetIds.some(id => !projectTargets.includes(id))) throw new ReleaseTestingValidationError("适配平台必须属于当前项目集");
    const normalizedTargets = validTargets(targetIds, catalog);
    const timestamp = now();
    const profile = workflowProfile(project.business), initial = profile.stages[0]!.id;
    if (!profile.testing && plannedSubmitDate) throw new ReleaseTestingValidationError("效能平台无需预计提测日期");
    const candidate: ReleaseCandidate = { id: randomUUID(), projectId: project.id, title: input.title.trim(), owner: input.owner?.trim() ?? "", taskType: validTaskType(input.taskType, project.business), testSupports: cleanPeople(input.testSupports), developers: cleanPeople(input.developers), priority: validPriority(input.priority), ...(plannedSubmitDate ? { plannedSubmitDate } : {}), ...(plannedCompletionDate ? { plannedCompletionDate } : {}), ...(actualCompletionDate ? { actualCompletionDate } : {}), linkedApps: targetNames(normalizedTargets, catalog), linkedTargets: normalizedTargets, currentProgress: initial, progressStatus: "in-progress", progressPercent: 0, checkpoints: stageMap(initial, profile), blockers: [], evidenceCount: 0, coverage: { done: 0, total: 0 }, updatedAt: timestamp, createdAt: timestamp };
    const personnel = await this.repository.listPersonnel();
    const defaultRelatedIds = availableDefaultRelatedIds(await this.repository.getTaskDefaults(), project.business, personnel);
    if (input.assignees !== undefined) Object.assign(candidate, normalizeAssignees(input.assignees, personnel, defaultRelatedIds));
    else {
      if (input.developers === undefined) candidate.developers = defaultRelatedIds.map(id => personnel.find(person => person.id === id)!.name);
      if (!candidate.owner) candidate.assignees = { ownerId: "", supportIds: [], relatedIds: input.developers === undefined ? defaultRelatedIds : [] };
    }
    if (profile.testing) candidate.testing = withDefaultCompatibility(undefined, catalog.filter(target => normalizedTargets.includes(target.id)), await this.repository.listCompatibilityMatrix());
    candidate.targetProgress = Object.fromEntries(normalizedTargets.map(targetId => [targetId, platformProgressFrom(candidate)]));
    await recordAssignment(candidate, undefined, this.repository, this.options.assignmentNotifications, actor);
    await this.repository.withTaskOrderLock(async repository => {
      const order = await repository.taskOrder();
      candidate.sortOrder = candidate.priority === "P0" ? firstTaskRank(order)
        : order.reduce((maximum, task) => Math.max(maximum, task.sortOrder ?? 0), -1024) + 1024;
      await repository.withCandidateLock(candidate.id, async locked => {
        await locked.saveCandidate(candidate);
        await recordTaskActivity(locked, undefined, candidate, actor);
      });
    });
    return candidate;
  }

  async updateCandidate(id: string, input: CandidateUpdate, actor?: TaskActor): Promise<ReleaseCandidate> {
    if (Object.keys(input).some(key => !CANDIDATE_UPDATE_FIELDS.some(field => field === key))) throw new ReleaseTestingValidationError("任务更新包含不支持的字段；请在平台详情内推进或使用超管阶段调整");
    const update = (orderingRepository: ReleaseTestingRepository) => orderingRepository.withCandidateLock(id, async repository => {
      if (actor) {
        await requireTaskOperator(repository, id, actor);
        if (!isTaskAdministrator(actor) && (input.title !== undefined || input.priority !== undefined)) throw new TaskAccessDeniedError("只有管理员可以修改任务名称和优先级");
        if (!isTaskAdministrator(actor) && input.taskType !== undefined) throw new TaskAccessDeniedError("只有管理员可以修改任务类型");
        if (!isTaskAdministrator(actor) && input.linkedTargets !== undefined) throw new TaskAccessDeniedError("只有管理员可以修改适配平台");
        if (!isTaskAdministrator(actor) && [input.owner, input.assignees, input.testSupports, input.developers].some(value => value !== undefined)) throw new TaskAccessDeniedError("只有管理员可以修改任务人员");
      }
      return new ReleaseTestingService(repository, this.options).updateCandidateLocked(id, input, actor);
    });
    // Match creation and manual moves: order lock first, then candidate lock.
    // Check the actual priority transition only after re-reading the locked task.
    return input.priority === "P0" ? this.repository.withTaskOrderLock(update) : update(this.repository);
  }

  private async updateCandidateLocked(id: string, input: CandidateUpdate, actor?: TaskActor): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== candidate.updatedAt) throw new ReleaseTestingValidationError("任务已被更新，请重新打开任务后操作");
    const profile = taskWorkflow(candidate, await this.repository.listProjects());
    aggregatePlatformProgress(candidate, profile);
    if (!profile.selfTesting && input.selfTesting !== undefined) throw new ReleaseTestingValidationError("当前业务不适用自测内容");
    if (!profile.testing && (input.submissions !== undefined || input.testing !== undefined || input.plannedSubmitDate)) throw new ReleaseTestingValidationError("效能平台无需提测或测试方案");
    const beforeContent = new Map(candidate.linkedTargets.map(id => [id, scopedTaskFingerprint(candidate, [id], false)]));
    const previousTargets = new Set(candidate.linkedTargets);
    if (input.title !== undefined && !input.title.trim()) throw new ReleaseTestingValidationError("任务标题不能为空");
    if (input.priority !== undefined && !["P0", "P1", "P2", "P3"].includes(input.priority)) throw new ReleaseTestingValidationError("优先级无效");
    if (input.progressStatus !== undefined && !["in-progress", "blocked", "paused", "completed"].includes(input.progressStatus)) throw new ReleaseTestingValidationError("进度状态无效");
    const timestamp = now(candidate.updatedAt);
    const beforeActivity = structuredClone(candidate);
    const previousAssignment = { owner: candidate.owner, assignees: candidate.assignees };
    const previousPeople = JSON.stringify([candidate.owner, candidate.testSupports, candidate.developers]);
    if (input.taskType !== undefined && !TASK_TYPES.includes(input.taskType)) throw new ReleaseTestingValidationError("任务类型无效");
    if (input.title !== undefined) candidate.title = input.title.trim();
    if (input.owner !== undefined) candidate.owner = input.owner.trim();
    if (input.taskType !== undefined) candidate.taskType = input.taskType;
    if (input.testSupports !== undefined) candidate.testSupports = cleanPeople(input.testSupports);
    if (input.developers !== undefined) candidate.developers = cleanPeople(input.developers);
    if (input.assignees !== undefined) Object.assign(candidate, await normalizeAssignees(input.assignees, await this.repository.listPersonnel()));
    else if (previousPeople !== JSON.stringify([candidate.owner, candidate.testSupports, candidate.developers])) delete candidate.assignees;
    if (input.priority !== undefined) candidate.priority = validPriority(input.priority);
    if (input.plannedSubmitDate !== undefined) candidate.plannedSubmitDate = validDate(input.plannedSubmitDate, "预计提测日期");
    if (input.plannedCompletionDate !== undefined) candidate.plannedCompletionDate = validDate(input.plannedCompletionDate, "预计完成日期");
    if (input.actualCompletionDate !== undefined) candidate.actualCompletionDate = validDate(input.actualCompletionDate, "实际完成日期");
    if (input.requirement !== undefined) candidate.requirement = normalizeRequirement(input.requirement);
    if (input.submissions !== undefined) candidate.submissions = normalizeSubmissions(input.submissions);
    if (input.testing !== undefined) candidate.testing = normalizeTesting(input.testing);
    if (input.linkedTargets !== undefined) {
      const catalog = await this.repository.listTargets();
      const targetIds = input.linkedTargets;
      const project = (await this.repository.listProjects()).find(item => item.id === candidate.projectId);
      if (!project || targetIds.some(targetId => !project.targets.includes(targetId))) throw new ReleaseTestingValidationError("适配平台必须属于当前项目集");
      candidate.linkedTargets = validTargets(targetIds, catalog);
      candidate.linkedApps = targetNames(candidate.linkedTargets, catalog);
      candidate.targetProgress = Object.fromEntries(candidate.linkedTargets.map(targetId => {
        if (previousTargets.has(targetId)) {
          const progress = candidate.targetProgress?.[targetId];
          if (!progress) throw new ReleaseTestingValidationError("任务平台进度数据不完整，请先检查任务");
          return [targetId, progress];
        }
        return [targetId, platformProgressFrom({
          ...candidate, currentProgress: profile.stages[0]!.id, releaseState: undefined, progressStatus: "in-progress", progressPercent: 0,
          checkpoints: stageMap(profile.stages[0]!.id, profile), blockers: [], evidenceCount: 0, updatedAt: timestamp,
        })];
      }));
    }
    if (profile.testing && (input.testing !== undefined || input.linkedTargets !== undefined)) {
      const [catalog, matrix] = await Promise.all([this.repository.listTargets(), this.repository.listCompatibilityMatrix()]);
      candidate.testing = withDefaultCompatibility(candidate.testing, catalog.filter(target => candidate.linkedTargets.includes(target.id)), matrix);
    }
    if (input.selfTesting !== undefined) {
      if (Object.keys(input.selfTesting).some(id => !candidate.linkedTargets.includes(id))) throw new ReleaseTestingValidationError("自测内容的平台必须属于当前任务");
      const entries = Object.entries(input.selfTesting).map(([targetId, value]) => {
        if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["content", "updatedAt"].includes(key))
          || (value.content !== undefined && typeof value.content !== "string")) throw new ReleaseTestingValidationError("自测内容格式无效");
        const content = cleanWorkText(value.content, "自测内容");
        const previous = candidate.selfTesting?.[targetId];
        return [targetId, { ...(content ? { content } : {}), updatedAt: previous && previous.content === content && previous.updatedAt ? previous.updatedAt : timestamp }];
      });
      candidate.selfTesting = { ...candidate.selfTesting, ...Object.fromEntries(entries) };
    }
    if (input.targetId !== undefined && !candidate.linkedTargets.includes(input.targetId)) throw new ReleaseTestingValidationError("该平台不属于当前测试任务");

    const hasProgressInput = input.progressStatus !== undefined || input.progressPercent !== undefined || input.blockers !== undefined;
    if (hasProgressInput) {
      const ownerIssue = taskOwnerIssue(candidate, await this.repository.listPersonnel());
      if (ownerIssue) throw new ReleaseTestingValidationError(`无法更新进度：${ownerIssue}`);
      if (!input.targetId) throw new ReleaseTestingValidationError("请指定需要更新状态的适配平台");
      const progress = candidate.targetProgress?.[input.targetId];
      if (!progress) throw new ReleaseTestingValidationError("任务平台进度数据不完整，请先检查任务");
      if (!profileAllowsStage(profile, progress.currentProgress)) throw new ReleaseTestingValidationError("当前阶段不适用于此业务，请由超管调整阶段");
      applyProgressChange(progress, input);
      progress.updatedAt = timestamp;
    }
    if (profile.reports) invalidatePendingRelease(candidate, timestamp, candidate.linkedTargets.filter(id => beforeContent.has(id) && beforeContent.get(id) !== scopedTaskFingerprint(candidate, [id], false)));
    aggregatePlatformProgress(candidate, profile);
    candidate.updatedAt = timestamp;
    if (candidate.priority === "P0" && beforeActivity.priority !== "P0") candidate.sortOrder = firstTaskRank(await this.repository.taskOrder());
    await recordAssignment(candidate, previousAssignment, this.repository, this.options.assignmentNotifications, actor);
    await this.repository.saveCandidate(candidate);
    await recordTaskActivity(this.repository, beforeActivity, candidate, actor, hasProgressInput ? input.targetId : undefined);
    return candidate;
  }

  async advanceCandidate(id: string, input: { expectedUpdatedAt: string; targetId: string; note?: string }, actor?: TaskActor): Promise<ReleaseCandidate> {
    if (Object.keys(input).some(key => !["expectedUpdatedAt", "targetId", "note"].includes(key))) throw new ReleaseTestingValidationError("推进请求包含不支持的字段；请在平台详情内推进");
    return this.repository.withCandidateLock(id, async repository => {
      if (actor) {
        await requireTaskOperator(repository, id, actor);
        const task = await repository.findCandidate(id);
        if (!canAdvanceTaskStage(actor, task?.targetProgress?.[input.targetId]?.currentProgress)) throw new TaskAccessDeniedError("任务主责可以推进测试或开发阶段；提测确认和上线由管理员操作");
      }
      return new ReleaseTestingService(repository, this.options).advanceCandidateLocked(id, input, actor);
    });
  }

  async correctCandidateStage(id: string, input: { expectedUpdatedAt: string; targetId: string; progress: unknown; reason: string }, actor: { id: string; displayName?: string; roles: readonly string[] }): Promise<ReleaseCandidate> {
    if (!actor.roles.includes("super_admin")) throw new ReleaseTestingValidationError("只有超级管理员可以调整平台阶段");
    if (Object.keys(input).some(key => !["expectedUpdatedAt", "targetId", "progress", "reason"].includes(key))) throw new ReleaseTestingValidationError("阶段调整包含不支持的字段");
    const next = input.progress;
    if (!isCorrectableProgress(next)) throw new ReleaseTestingValidationError("只能选择业务执行阶段，待签发、待发布和已上线须由发布流程推进");
    if (typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 500) throw new ReleaseTestingValidationError("请填写调整原因，最多 500 字");
    return this.repository.withCandidateLock(id, async repository => {
      const candidate = await repository.findCandidate(id);
      if (!candidate) throw new ReleaseTestingNotFoundError(id);
      if (input.expectedUpdatedAt !== candidate.updatedAt) throw new ReleaseTestingValidationError("任务已被更新，请重新读取后调整阶段");
      if (candidate.archivedAt) throw new ReleaseTestingValidationError("请先恢复归档任务再调整阶段");
      if (!candidate.linkedTargets.includes(input.targetId)) throw new ReleaseTestingValidationError("该平台不属于当前测试任务");
      if (candidate.linkedTargets.some(targetId => !candidate.targetProgress?.[targetId])) throw new ReleaseTestingValidationError("任务平台进度数据不完整，请先检查任务");
      const progress = candidate.targetProgress![input.targetId]!;
      if (progress.currentProgress === next) throw new ReleaseTestingValidationError("所选平台已经处于该阶段");
      const before = structuredClone(progress);
      const timestamp = now(candidate.updatedAt);
      const profile = taskWorkflow(candidate, await repository.listProjects());
      if (!profileAllowsStage(profile, next)) throw new ReleaseTestingValidationError("该阶段不属于当前业务流程");
      const progressIds = profile.stages.map(stage => stage.id);
      const nextIndex = progressIds.indexOf(next);
      const invalidatedReleaseTargetIds = progress.releaseState === "pending-release" ? [input.targetId] : [];
      // Preserve real earlier completions; a forced jump never fabricates a passed test.
      for (const [index, stage] of progressIds.entries()) {
        const checkpoint = progress.checkpoints[stage];
        if (index < nextIndex && checkpoint?.status === "passed") continue;
        progress.checkpoints[stage] = {
          ...(checkpoint?.owner ? { owner: checkpoint.owner } : {}),
          evidenceCount: checkpoint?.evidenceCount ?? 0,
          status: index < nextIndex ? "skipped" : index === nextIndex ? "in-progress" : "pending",
        };
      }
      progress.currentProgress = next;
      delete progress.releaseState;
      delete progress.releaseReportId;
      progress.progressStatus = "in-progress";
      progress.progressPercent = 0;
      progress.blockers = [];
      progress.updatedAt = timestamp;
      // A stage correction only revokes the selected platform's approval.
      candidate.stageCorrections = [...(candidate.stageCorrections ?? []), {
        id: randomUUID(), targetId: input.targetId, before, progress: next, reason: input.reason.trim(),
        actor: { id: actor.id, displayName: actor.displayName?.trim() || actor.id }, createdAt: timestamp, invalidatedReleaseTargetIds,
      }];
      aggregatePlatformProgress(candidate, profile);
      candidate.updatedAt = timestamp;
      await repository.saveCandidate(candidate);
      return candidate;
    });
  }

  private async advanceCandidateLocked(id: string, input: { expectedUpdatedAt: string; targetId: string; note?: string }, actor?: TaskActor): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    if (input.expectedUpdatedAt !== candidate.updatedAt) throw new ReleaseTestingValidationError("任务已被更新，请重新打开任务后推进");
    const profile = taskWorkflow(candidate, await this.repository.listProjects());
    aggregatePlatformProgress(candidate, profile);
    const ownerIssue = taskOwnerIssue(candidate, await this.repository.listPersonnel());
    if (ownerIssue) throw new ReleaseTestingValidationError(`无法推进阶段：${ownerIssue}`);
    const advancement = platformAdvanceState(candidate, input.targetId, profile);
    if (advancement.reason) throw new ReleaseTestingValidationError(advancement.reason);
    const beforeActivity = structuredClone(candidate);
    const timestamp = now(candidate.updatedAt);
    advanceProgress(advancement.progress!, input, profile);
    advancement.progress!.updatedAt = timestamp;
    aggregatePlatformProgress(candidate, profile);
    candidate.updatedAt = timestamp;
    await this.repository.saveCandidate(candidate);
    await recordTaskActivity(this.repository, beforeActivity, candidate, actor, input.targetId, "advance", input.note);
    return candidate;
  }

  async reorderProjects(ids: string[]): Promise<DeliveryProject[]> {
    return this.repository.withProjectCatalogLock(async repository => {
      const projects = await repository.listProjects();
      this.validateOrder(ids, projects.map(project => project.id), "项目集排序");
      const targets = await repository.listTargets();
      const byId = new Map(projects.map(project => [project.id, project]));
      const projectTargetIds = new Set(projects.flatMap(project => project.targets));
      const targetsById = new Map(targets.map(target => [target.id, target]));
      const orderedTargets = [
        ...ids.flatMap(id => byId.get(id)?.targets ?? []).map(id => targetsById.get(id)).filter((target): target is SoftwareTarget => Boolean(target)),
        ...targets.filter(target => !projectTargetIds.has(target.id)),
      ];
      const timestamp = now();
      for (const [sortOrder, id] of ids.entries()) {
        const project = byId.get(id);
        if (!project) throw new ReleaseTestingValidationError("项目集排序包含未知项目");
        project.sortOrder = sortOrder;
        project.updatedAt = timestamp;
        await repository.saveProject(project);
      }
      if (!sameValues(orderedTargets.map(target => target.id), targets.map(target => target.id))) await repository.saveTargets(orderedTargets);
      return repository.listProjects();
    });
  }
  async updateProject(id: string, input: { name?: string; business?: ProjectBusiness; logoDataUrl?: string | null; regressionScope?: string; planet?: unknown; expectedUpdatedAt?: string }): Promise<DeliveryProject> {
    return this.repository.withProjectCatalogLock(async repository => {
      const projects = await repository.listProjects();
      const project = projects.find(item => item.id === id);
      if (!project) throw new ReleaseTestingNotFoundError(id);
      const hasPlanet = Object.hasOwn(input, "planet");
      if (hasPlanet && input.expectedUpdatedAt !== project.updatedAt) throw new ReleaseTestingValidationError("项目已更新，请重新打开个性配置后保存");
      if (Object.hasOwn(input, "business")) {
        if (!isProjectBusiness(input.business)) throw new ReleaseTestingValidationError("业务分类无效");
        const capacityError = input.business !== project.business ? projectCapacityError(projects, input.business) : undefined;
        if (capacityError) throw new ReleaseTestingValidationError(capacityError);
        if (input.business !== project.business && !hasPlanet) project.planet = moveProjectPlanet(project, input.business, projects);
        project.business = input.business;
      }
      if (hasPlanet) {
        try { project.planet = validateProjectPlanet(input.planet, id, project.business, projects); }
        catch (error) { if (error instanceof ProjectPlanetValidationError) throw new ReleaseTestingValidationError(error.message); throw error; }
      }
      if (Object.hasOwn(input, "regressionScope")) {
        if (typeof input.regressionScope !== "string" || input.regressionScope.length > REGRESSION_SCOPE_MAX_LENGTH) throw new ReleaseTestingValidationError(`通用回归范围须为文字，最多 ${REGRESSION_SCOPE_MAX_LENGTH} 字`);
        project.regressionScope = input.regressionScope.replace(/\r\n?/g, "\n").trim();
      }
      if (input.name !== undefined) {
        const normalizedName = canonicalProjectGroup(input.name);
        if (!normalizedName) throw new ReleaseTestingValidationError("项目名称不能为空");
        if (projects.some(item => item.id !== id && canonicalProjectGroup(item.name) === normalizedName)) throw new ReleaseTestingValidationError("项目集已存在，请使用其他名称");
        project.name = normalizedName;
      }
      if (Object.hasOwn(input, "logoDataUrl")) {
        const logoDataUrl = normalizeProjectLogo(input.logoDataUrl);
        project.logoDataUrl = logoDataUrl ?? PROJECT_LOGO_CONFIG.generic;
      }
      project.updatedAt = new Date(Math.max(Date.now(), Date.parse(project.updatedAt) + 1)).toISOString();
      await repository.saveProject(project);
      return project;
    });
  }
  async renameProject(id: string, name: string): Promise<DeliveryProject> { return this.updateProject(id, { name }); }

  async deleteProject(id: string): Promise<DeliveryProject[]> {
    return this.repository.withProjectCatalogLock(async repository => {
      const projects = await repository.listProjects();
      const project = projects.find(item => item.id === id);
      if (!project) throw new ReleaseTestingNotFoundError(id);
      const candidates = await repository.listCandidates();
      if (candidates.some(candidate => candidate.projectId === id)) throw new ReleaseTestingValidationError("项目下存在任务，请先处理任务后再删除项目");
      const targets = await repository.listTargets();
      await repository.deleteProject(id);
      if (project.targets.length) await repository.saveTargets(targets.filter(target => !project.targets.includes(target.id)));
      return repository.listProjects();
    });
  }
  async reorderCandidates(projectId: string, ids: string[]): Promise<ReleaseCandidate[]> {
    return this.repository.withTaskOrderLock(async repository => {
      const projects = await repository.listProjects();
      if (!projects.some(project => project.id === projectId)) throw new ReleaseTestingValidationError("项目不存在");
      const order = await repository.taskOrder();
      this.validateOrder(ids, order.filter(task => task.projectId === projectId).map(task => task.id), "任务排序");
      let index = 0;
      const reordered = order.map(task => task.projectId === projectId ? ids[index++]! : task.id);
      for (const [position, id] of reordered.entries()) await repository.withCandidateLock(id, async locked => {
        const candidate = await locked.findCandidate(id);
        if (!candidate) throw new ReleaseTestingNotFoundError(id);
        candidate.sortOrder = position * 1024;
        await locked.saveCandidate(candidate);
      });
      return (await repository.listCandidates()).filter(candidate => candidate.projectId === projectId);
    });
  }
  private validateOrder(ids: string[], expected: string[], label: string): void { if (ids.length !== expected.length || new Set(ids).size !== ids.length || ids.some(id => !expected.includes(id))) { const subject = label === "任务排序" ? "任务" : "项目集"; throw new ReleaseTestingValidationError(label + "必须包含当前全部" + subject + "且不能重复"); } }
  async addAttachment(id: string, input: Pick<TaskAttachment, "fileName" | "mediaType" | "size" | "data">, category: TaskAttachmentCategory = "submission", targetId?: string, actor?: TaskActor): Promise<ReleaseCandidate> {
    return this.repository.withCandidateLock(id, async repository => {
      if (actor) await requireTaskOperator(repository, id, actor);
      return new ReleaseTestingService(repository, this.options).addAttachmentLocked(id, input, category, targetId, actor);
    });
  }
  private async addAttachmentLocked(id: string, input: Pick<TaskAttachment, "fileName" | "mediaType" | "size" | "data">, category: TaskAttachmentCategory = "submission", targetId?: string, actor?: TaskActor): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    const profile = taskWorkflow(candidate, await this.repository.listProjects());
    if (!profile.testing && category !== "requirement") throw new ReleaseTestingValidationError("效能平台无需提测单或测试方案附件");
    if (category !== "requirement" && category !== "submission" && category !== "testing") throw new ReleaseTestingValidationError("附件归属页面无效");
    if (targetId && !candidate.linkedTargets.includes(targetId)) throw new ReleaseTestingValidationError("附件平台必须属于当前任务");
    const timestamp = now(), attachmentId = randomUUID();
    const name = actor?.displayName?.trim() || actor?.username?.trim() || actor?.id;
    const uploadedBy = name ? { ...(actor?.id ? { id: actor.id } : {}), name } : undefined;
    await this.repository.saveAttachment({ fileName: input.fileName, mediaType: input.mediaType, size: input.size, data: input.data,
      id: attachmentId, candidateId: id, createdAt: timestamp, category, ...(targetId ? { targetId } : {}), ...(uploadedBy ? { uploadedBy } : {}) });
    if (category === "submission") candidate.submissionAttachmentId = attachmentId;
    candidate.attachmentRevision = attachmentId;
    const shared = category === "requirement" || !targetId;
    candidate.attachmentRevisions = { ...candidate.attachmentRevisions, [shared ? "*" : targetId]: attachmentId };
    if (profile.reports) invalidatePendingRelease(candidate, timestamp, shared ? candidate.linkedTargets : [targetId]);
    aggregatePlatformProgress(candidate, profile);
    candidate.updatedAt = timestamp;
    await this.repository.saveCandidate(candidate);
    return candidate;
  }
  async readAttachment(id: string): Promise<TaskAttachment> { const attachment = await this.repository.readAttachment(id); if (!attachment) throw new ReleaseTestingNotFoundError(id); return attachment; }
}
