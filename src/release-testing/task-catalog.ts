import { supportsProgressStatus, WORKFLOW_STAGE_CATALOG } from "./types.js";
import { taskWorkflow, workflowProfile, profileAllowsStage, type WorkflowProfile } from "./workflow-profiles.js";
import { TASK_TYPES, type DeliveryProject, type ReleaseCandidate, type SoftwareTarget, type WorkflowBoard } from "./types.js";
import { TARGET_PLATFORM_IDS } from "./catalog.js";
import { PROJECT_BUSINESSES } from "./project-business.js";
import { platformAdvanceState } from "./workflow.js";
import { emptyTaskTypeCounts, type TaskTypeCounts } from "./task-types.js";

export const TASK_VIEWS = ["active", "actionable", "history", "archived", "all", "attention"] as const;
export const TASK_SORTS = ["manual", "updated", "created", "priority"] as const;
export interface TaskQuery {
  view: typeof TASK_VIEWS[number]; sort: typeof TASK_SORTS[number]; page: number; pageSize: number;
  q: string; projectId: string; business: string; platform: string; ownerId: string; stage: string; priority: string; taskType: string;
  mine: boolean; unassigned: boolean; attention: "" | "blocked" | "paused" | "ready";
}
export const DEFAULT_TASK_QUERY: TaskQuery = { view: "active", sort: "manual", page: 1, pageSize: 24, q: "", projectId: "", business: "", platform: "", ownerId: "", stage: "", priority: "", taskType: "", mine: false, unassigned: false, attention: "" };
export class TaskQueryError extends Error {}

/** Public filters never accept an actor ID or role supplied by the caller. */
export function parseTaskQuery(params: URLSearchParams): TaskQuery {
  const query = { ...DEFAULT_TASK_QUERY };
  for (const key of ["q", "projectId", "ownerId"] as const) {
    query[key] = (params.get(key) ?? "").trim();
    if (query[key].length > 160) throw new TaskQueryError("筛选内容过长");
  }
  const choices = { view: TASK_VIEWS, sort: TASK_SORTS, platform: ["", ...TARGET_PLATFORM_IDS], business: ["", ...PROJECT_BUSINESSES.map(value => value.id)],
    stage: ["", ...WORKFLOW_STAGE_CATALOG.filter(stage => stage.id !== "release-flow").map(stage => stage.id), "report-preparation", "pending-signature", "pending-release", "launched"], priority: ["", "P0", "P1", "P2", "P3"], taskType: ["", ...TASK_TYPES], attention: ["", "blocked", "paused", "ready"] };
  for (const [key, values] of Object.entries(choices)) {
    const value = params.get(key);
    if (value === null) continue;
    if (!(values as readonly string[]).includes(value)) throw new TaskQueryError("筛选条件无效");
    Object.assign(query, { [key]: value });
  }
  for (const key of ["page", "pageSize"] as const) {
    const raw = params.get(key);
    if (raw === null) continue;
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > (key === "pageSize" ? 100 : 1_000_000)) throw new TaskQueryError("分页参数无效");
    query[key] = Number(raw);
  }
  for (const key of ["mine", "unassigned"] as const) {
    if (params.has(key) && !["true", "false"].includes(params.get(key)!)) throw new TaskQueryError("人员筛选无效");
    query[key] = params.get(key) === "true";
  }
  if (query.unassigned && (query.mine || query.ownerId)) throw new TaskQueryError("未分配筛选不能同时指定主责");
  return query;
}

/** Scope-aware filter labels use the same stage catalog as task advancement. */
export function taskStageOptions(projects: readonly DeliveryProject[], projectId = "", business = "") {
  const profiles = [...new Set(projects.filter(project => (!projectId || project.id === projectId) && (!business || project.business === business)).map(project => project.business))].map(workflowProfile);
  const stages = [...new Map(profiles.flatMap(profile => profile.stages).filter(stage => stage.id !== "release-flow").map(stage => [stage.id, { value: stage.id, label: stage.shortLabel }])).values()];
  const release = profiles.some(profile => profile.reports) ? { "report-preparation": "报告准备", "pending-signature": "待签发", "pending-release": "待发布", launched: "已上线" } : { "pending-release": "待发布", launched: "已上线" };
  return [...stages, ...Object.entries(release).map(([value, label]) => ({ value, label }))];
}

export interface TaskQueryScope { query: TaskQuery; projectIds?: string[]; targetIds?: string[]; actorOwnerIds: string[]; administrator: boolean; }
export interface TaskSignal {
  id: string; projectId: string; completed: boolean; archived: boolean; blocked: boolean; paused: boolean; ready: boolean;
  awaitingReview: boolean; readyToLaunch: boolean;
}
export interface TaskPage {
  items: ReleaseCandidate[]; total: number; page: number; pageSize: number;
  /** Current view and other filters, before the type filter and pagination. */
  taskTypeCounts: TaskTypeCounts;
  actionableP0Count: number;
  attentionCounts: Record<"all" | "blocked" | "paused" | "ready", number>;
  counts: Record<"active" | "actionable" | "history" | "archived" | "all" | "attention", number>;
}
export interface TaskOverview {
  total: number;
  projects: Array<{ id: string; taskCount: number; blockedCount: number; pausedCount: number; readyCount: number; attentionCount: number; signals: Array<{ id: string; status: "blocked" | "paused" | "ready" | "normal" }> }>;
}
export interface TaskDetailData { task: ReleaseCandidate; evidence: WorkflowBoard["evidence"]; attachments: WorkflowBoard["attachments"]; }
export interface TaskWorkspaceBoard extends WorkflowBoard { taskPage: Omit<TaskPage, "items">; taskQuery: TaskQuery; taskOverview: TaskOverview; }

export function taskSignal(task: ReleaseCandidate, profile: WorkflowProfile = workflowProfile(), targetIds?: string[]): TaskSignal {
  const entries = task.linkedTargets.flatMap(id => task.targetProgress?.[id] ? [{ id, progress: task.targetProgress[id]! }] : []);
  const focused = targetIds ? entries.filter(entry => targetIds.includes(entry.id)) : entries;
  return { id: task.id, projectId: task.projectId, archived: Boolean(task.archivedAt),
    completed: task.linkedTargets.length > 0 && entries.length === task.linkedTargets.length && entries.every(({ progress }) => progress.currentProgress === "release-flow" && progress.releaseState === "launched"),
    blocked: focused.some(({ progress }) => profileAllowsStage(profile, progress.currentProgress) && supportsProgressStatus(progress.currentProgress)
      && (progress.progressStatus === "blocked" || (progress.progressStatus === "completed" && progress.blockers.length > 0))), paused: focused.some(({ progress }) => profileAllowsStage(profile, progress.currentProgress) && supportsProgressStatus(progress.currentProgress) && progress.progressStatus === "paused"),
    ready: focused.some(({ id, progress }) => supportsProgressStatus(progress.currentProgress) && progress.progressStatus === "completed" && !platformAdvanceState(task, id, profile).reason && progress.currentProgress !== "release-flow"),
    awaitingReview: profile.reports && focused.some(({ progress }) => progress.currentProgress === "release-flow" && progress.releaseState === "pending-signature"),
    readyToLaunch: focused.some(({ progress }) => progress.currentProgress === "release-flow" && progress.releaseState === "pending-release"),
  };
}

export function taskSummary(task: ReleaseCandidate): ReleaseCandidate {
  const { requirement: _requirement, submissions: _submissions, testing: _testing, selfTesting: _selfTesting, stageCorrections: _corrections,
    attachmentRevisions: _revisions, attachmentRevision: _revision, submissionAttachmentId: _attachment, ...summary } = task;
  return structuredClone(summary);
}

export function taskOverview(signals: TaskSignal[], projects: DeliveryProject[]): TaskOverview {
  return { total: signals.length, projects: projects.map(project => {
    const members = signals.filter(task => task.projectId === project.id && !task.archived);
    return { id: project.id, taskCount: members.length, blockedCount: members.filter(task => task.blocked).length, pausedCount: members.filter(task => task.paused).length,
      readyCount: members.filter(task => task.ready).length, attentionCount: members.filter(task => task.blocked || task.paused || task.ready).length,
      signals: members.slice(0, 24).map(task => ({ id: task.id, status: task.blocked ? "blocked" : task.paused ? "paused" : task.ready ? "ready" : "normal" })) };
  }) };
}

export function resolveTaskScope(query: TaskQuery, projects: DeliveryProject[], targets: SoftwareTarget[], actorOwnerIds: string[], administrator: boolean): TaskQueryScope {
  return { query, actorOwnerIds, administrator,
    ...(query.projectId || query.business ? { projectIds: projects.filter(project => (!query.projectId || query.projectId === project.id) && (!query.business || query.business === project.business)).map(project => project.id) } : {}),
    ...(query.platform ? { targetIds: targets.filter(target => target.platform === query.platform).map(target => target.id) } : {}),
  };
}

/** In-memory repository semantics mirror the PostgreSQL predicates. */
export function queryTaskPage(tasks: ReleaseCandidate[], scope: TaskQueryScope, projects: DeliveryProject[] = []): TaskPage {
  const { query, actorOwnerIds, administrator } = scope;
  const scopeTasks = tasks.filter(task => (!scope.projectIds || scope.projectIds.includes(task.projectId))
    && (!scope.targetIds || task.linkedTargets.some(id => scope.targetIds!.includes(id)))
    && (!query.ownerId || task.assignees?.ownerId === query.ownerId)
    && (!query.unassigned || !task.assignees?.ownerId)
    && (!query.mine || actorOwnerIds.includes(task.assignees?.ownerId ?? ""))
    && (!query.priority || task.priority === query.priority)
    && (!query.q || `${task.id}\n${task.title}`.toLocaleLowerCase().includes(query.q.toLocaleLowerCase()))
    && (!query.stage || task.linkedTargets.some(id => { const progress = task.targetProgress?.[id]; return (!scope.targetIds || scope.targetIds.includes(id)) && (progress?.currentProgress === "release-flow" ? progress.releaseState : progress?.currentProgress) === query.stage; })));
  const views = (task: ReleaseCandidate) => {
    const profile = taskWorkflow(task, projects), signal = taskSignal(task, profile, scope.targetIds), owner = actorOwnerIds.includes(task.assignees?.ownerId ?? "");
    return { active: !signal.archived && !signal.completed, history: !signal.archived && signal.completed, archived: signal.archived, all: !signal.archived,
      actionable: !signal.archived && ((administrator && ((!signal.completed && !task.assignees?.ownerId) || signal.awaitingReview || signal.readyToLaunch)) || (owner && (signal.blocked || signal.paused || signal.ready || (profile.reports && task.linkedTargets.some(id => (!scope.targetIds || scope.targetIds.includes(id)) && task.targetProgress?.[id]?.releaseState === "report-preparation"))))),
      attention: !signal.archived && (query.attention ? signal[query.attention] : signal.blocked || signal.paused || signal.ready) };
  };
  const taskTypeCounts = emptyTaskTypeCounts();
  for (const task of scopeTasks) if (views(task)[query.view]) taskTypeCounts[task.taskType]++;
  const base = scopeTasks.filter(task => !query.taskType || task.taskType === query.taskType);
  const counts = Object.fromEntries(TASK_VIEWS.map(view => [view, base.filter(task => views(task)[view]).length])) as TaskPage["counts"];
  const actionableP0Count = base.filter(task => task.priority === "P0" && views(task).actionable).length;
  const sorted = base.filter(task => views(task)[query.view]).sort((a, b) => {
    const tie = a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    return query.sort === "updated" ? b.updatedAt.localeCompare(a.updatedAt) || tie
      : query.sort === "created" ? b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
      : query.sort === "priority" ? a.priority.localeCompare(b.priority) || tie
      : (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) || tie;
  });
  const total = sorted.length, page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
  const signals = base.map(task => taskSignal(task, taskWorkflow(task, projects), scope.targetIds)).filter(task => !task.archived);
  const attentionCounts = { all: signals.filter(task => task.blocked || task.paused || task.ready).length,
    blocked: signals.filter(task => task.blocked).length, paused: signals.filter(task => task.paused).length, ready: signals.filter(task => task.ready).length };
  return { items: sorted.slice((page - 1) * query.pageSize, page * query.pageSize).map(taskSummary), total, page, pageSize: query.pageSize, counts, attentionCounts, actionableP0Count, taskTypeCounts };
}
