import { randomUUID } from "node:crypto";
import { canonicalProjectGroup } from "./catalog.js";
import { DEFAULT_TARGETS, WORKFLOW_STAGES, WORKFLOW_STATE_LABELS, WORKFLOW_STATE_STAGE, type DeliveryProject, type EvidenceRecord, type PlatformProgress, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type TaskAttachment, type WorkflowBoard, type WorkflowStage, type WorkflowState, type WorkflowStatus, type TestPriority } from "./types.js";

const STAGE_IDS = WORKFLOW_STAGES.map(stage => stage.id);
const STATE_ORDER: WorkflowState[] = [
  "to-submit", "ready-to-test", "testing", "test-completed", "test-fix-verification", "ready-for-pre-release",
  "pre-release-ready-to-test", "pre-release-testing", "pre-release-completed", "pre-release-fix-verification", "ready-for-install-verification",
  "overwrite-verification", "review", "launched",
];

const PAUSED_STATES = new Set<WorkflowState>(["test-paused", "pre-release-paused"]);

function slug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-|-$/g, "") || randomUUID();
}

function isLegacyProjectId(value: string): boolean {
  return /^(hardware|software)-/i.test(value);
}

function stageMap(currentStage: WorkflowStage): Record<WorkflowStage, StageCheckpoint> {
  const index = STAGE_IDS.indexOf(currentStage);
  return Object.fromEntries(STAGE_IDS.map((stage, stageIndex) => [stage, {
    status: stageIndex < index ? "passed" : stageIndex === index ? "in-progress" : "pending",
    evidenceCount: 0,
  }])) as Record<WorkflowStage, StageCheckpoint>;
}

function platformProgressFrom(candidate: Pick<ReleaseCandidate, "currentStage" | "currentState" | "resumeState" | "status" | "stages" | "blockers" | "evidenceCount" | "updatedAt">): PlatformProgress {
  return {
    currentStage: candidate.currentStage,
    currentState: candidate.currentState,
    resumeState: candidate.resumeState,
    status: candidate.status,
    stages: structuredClone(candidate.stages),
    blockers: [...candidate.blockers],
    evidenceCount: candidate.evidenceCount,
    updatedAt: candidate.updatedAt,
  };
}

function progressEntries(candidate: ReleaseCandidate): Array<[string, PlatformProgress]> {
  const existing = candidate.targetProgress ?? {};
  return candidate.linkedTargets.map(targetId => [targetId, existing[targetId] ? structuredClone(existing[targetId]) : platformProgressFrom(candidate)]);
}

function aggregatePlatformProgress(candidate: ReleaseCandidate): void {
  const entries = Object.values(candidate.targetProgress ?? {});
  if (!entries.length) return;
  const active = entries.find(progress => progress.status !== "completed") ?? entries[0];
  if (!active) return;
  candidate.currentStage = active.currentStage;
  candidate.currentState = active.currentState;
  candidate.status = entries.every(progress => progress.status === "completed")
    ? "completed"
    : entries.some(progress => progress.status === "blocked")
      ? "blocked"
      : entries.some(progress => progress.status === "awaiting-review")
        ? "awaiting-review"
        : entries.some(progress => progress.status === "on-track")
          ? "on-track"
          : "not-started";
  candidate.stages = structuredClone(active.stages);
  candidate.blockers = [...new Set(entries.flatMap(progress => progress.blockers))];
  candidate.coverage = {
    done: entries.reduce((sum, progress) => sum + Object.values(progress.stages).filter(stage => stage.status === "passed").length, 0),
    total: entries.length * STAGE_IDS.length,
  };
}

type ProgressLike = Pick<ReleaseCandidate, "currentStage" | "currentState" | "resumeState" | "status" | "stages" | "blockers">;

function advanceProgress(progress: ProgressLike, input: { note?: string; status?: "on-track" | "blocked" | "awaiting-review" }): void {
  const timestamp = now();
  const current = progress.stages[progress.currentStage];
  current.note = input.note?.trim() || current.note;
  current.decidedAt = timestamp;
  if (input.status === "blocked") {
    const pausedState: WorkflowState = progress.currentStage === "pre-release" ? "pre-release-paused" : "test-paused";
    progress.resumeState = progress.currentState;
    progress.currentState = pausedState;
    progress.status = "blocked";
    current.status = "blocked";
    if (input.note?.trim() && !progress.blockers.includes(input.note.trim())) progress.blockers.push(input.note.trim());
    return;
  }
  if (PAUSED_STATES.has(progress.currentState)) {
    progress.currentState = progress.resumeState ?? (progress.currentStage === "pre-release" ? "pre-release-testing" : "testing");
    progress.resumeState = undefined;
    progress.status = "on-track";
    current.status = "in-progress";
    return;
  }
  const currentIndex = STATE_ORDER.indexOf(progress.currentState);
  if (currentIndex < 0) throw new ReleaseTestingValidationError("当前流程状态无效");
  current.status = "passed";
  const nextState = STATE_ORDER[currentIndex + 1];
  if (!nextState) {
    progress.currentState = "launched";
    progress.currentStage = "release-review";
    progress.status = "completed";
    return;
  }
  const previousStage = progress.currentStage;
  progress.currentState = nextState;
  progress.currentStage = WORKFLOW_STATE_STAGE[nextState];
  current.status = progress.currentStage === previousStage ? "in-progress" : "passed";
  progress.stages[progress.currentStage].status = "in-progress";
  progress.status = input.status === "awaiting-review" ? "awaiting-review" : statusForState(nextState);
}

function stateForStage(stage: WorkflowStage): WorkflowState {
  return stage === "pre-release" ? "pre-release-ready-to-test" : stage === "install-verification" ? "overwrite-verification" : stage === "release-review" ? "review" : "ready-to-test";
}

function statusForState(state: WorkflowState): WorkflowStatus {
  if (PAUSED_STATES.has(state)) return "blocked";
  if (state === "review") return "awaiting-review";
  if (state === "launched") return "completed";
  if (state === "to-submit") return "not-started";
  return "on-track";
}

let lastTimestamp = 0;
function now(): string {
  const timestamp = Math.max(Date.now(), lastTimestamp + 1);
  lastTimestamp = timestamp;
  return new Date(timestamp).toISOString();
}

function cleanPeople(values: string[] | undefined): string[] { return [...new Set((values ?? []).map(value => value.trim()).filter(Boolean))]; }

function validDate(value: string | undefined, label: string): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : undefined;
  const normalized = parsed && !Number.isNaN(parsed.valueOf()) ? `${parsed.getUTCFullYear().toString().padStart(4, "0")}-${(parsed.getUTCMonth() + 1).toString().padStart(2, "0")}-${parsed.getUTCDate().toString().padStart(2, "0")}` : "";
  if (!parsed || normalized !== value) {
    throw new ReleaseTestingValidationError(`${label}格式无效`);
  }
  return value;
}

function validPriority(value: TestPriority | undefined): TestPriority { return value === "P0" || value === "P1" || value === "P2" || value === "P3" ? value : "P1"; }

function migrationOrder(left: ReleaseCandidate, right: ReleaseCandidate): number {
  const leftOrder = typeof left.sortOrder === "number" && Number.isFinite(left.sortOrder) ? left.sortOrder : Number.MAX_SAFE_INTEGER;
  const rightOrder = typeof right.sortOrder === "number" && Number.isFinite(right.sortOrder) ? right.sortOrder : Number.MAX_SAFE_INTEGER;
  return leftOrder - rightOrder || left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

function targetNames(ids: string[], catalog: SoftwareTarget[]): string[] {
  return [...new Set(ids.map(id => catalog.find(target => target.id === id)?.name).filter((value): value is string => Boolean(value)))];
}

function validTargets(ids: string[] | undefined, catalog: SoftwareTarget[]): string[] {
  const values = ids ?? [];
  const allowed = new Set(catalog.filter(target => target.enabled).map(target => target.id));
  if (values.some(value => !allowed.has(value))) throw new ReleaseTestingValidationError("适配端必须来自当前设置列表");
  return [...new Set(values)];
}

export class ReleaseTestingNotFoundError extends Error {
  constructor(id: string) { super(`release candidate '${id}' was not found`); this.name = "ReleaseTestingNotFoundError"; }
}

export class ReleaseTestingValidationError extends Error {
  constructor(message: string) { super(message); this.name = "ReleaseTestingValidationError"; }
}

export class ReleaseTestingService {
  private canonicalMigration?: Promise<void>;

  constructor(private readonly repository: ReleaseTestingRepository) {}

  private async ensureCanonicalProjects(): Promise<void> {
    this.canonicalMigration ??= this.migrateLegacyProjects();
    await this.canonicalMigration;
  }

  private async migrateLegacyProjects(): Promise<void> {
    const projects = await this.repository.listProjects();
    const groups = new Map<string, DeliveryProject[]>();
    for (const project of projects) {
      const canonical = canonicalProjectGroup(project.name);
      groups.set(canonical, [...(groups.get(canonical) ?? []), project]);
    }
    const migrations = [...groups.entries()].filter(([canonical, grouped]) => grouped.length > 1 || grouped.some(project => project.name !== canonical || isLegacyProjectId(project.id)));
    if (!migrations.length) return;
    const candidates = await this.repository.listCandidates();
    for (const [canonical, grouped] of migrations) {
      const canonicalProject = grouped.find(project => project.name === canonical);
      const source = canonicalProject ?? grouped[0];
      if (!source) continue;
      const baseId = `project-${slug(canonical)}`;
      const targetId = canonicalProject && !isLegacyProjectId(canonicalProject.id)
        ? canonicalProject.id
        : projects.some(project => project.id === baseId && !grouped.some(item => item.id === project.id))
          ? `${baseId}-${randomUUID().slice(0, 8)}`
          : baseId;
      const target = targetId === source.id ? source : { ...source, id: targetId, name: canonical };
      target.name = canonical;
      target.targets = [...new Set(grouped.flatMap(project => project.targets ?? []))];
      target.apps = [...new Set(grouped.flatMap(project => project.apps ?? []))];
      target.devices = [...new Set(grouped.flatMap(project => project.devices ?? []))];
      const sortOrders = grouped.map(project => project.sortOrder).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      target.sortOrder = sortOrders.length ? Math.min(...sortOrders) : undefined;
      target.updatedAt = now();
      await this.repository.saveProject(target);
      const projectIds = new Set(grouped.map(project => project.id));
      const mergedCandidates = candidates.filter(candidate => projectIds.has(candidate.projectId)).sort(migrationOrder);
      for (const [sortOrder, candidate] of mergedCandidates.entries()) {
        candidate.projectId = target.id;
        candidate.sortOrder = sortOrder;
        candidate.updatedAt = now();
        await this.repository.saveCandidate(candidate);
      }
      for (const project of grouped) {
        if (project.id !== target.id) await this.repository.deleteProject(project.id);
      }
    }
  }

  async board(): Promise<WorkflowBoard> {
    await this.ensureCanonicalProjects();
    const [projects, candidates, evidence, attachments, targets] = await Promise.all([
      this.repository.listProjects(), this.repository.listCandidates(), this.repository.listEvidence(), this.repository.listAttachments(), this.repository.listTargets(),
    ]);
    return {
      stages: WORKFLOW_STAGES,
      projects,
      candidates,
      evidence,
      attachments,
      targets,
      metrics: {
        activeCandidates: candidates.filter(candidate => candidate.status !== "completed").length,
        blockedCandidates: candidates.filter(candidate => candidate.status === "blocked").length,
        awaitingReview: candidates.filter(candidate => candidate.status === "awaiting-review").length,
        readyToLaunch: candidates.filter(candidate => candidate.currentState === "review" && candidate.status !== "blocked").length,
      },
    };
  }

  async createProject(input: { name: string; owner: string; apps?: string[]; targets?: string[]; devices?: string[] }): Promise<DeliveryProject> {
    await this.ensureCanonicalProjects();
    if (!input.name?.trim() || !input.owner?.trim()) throw new ReleaseTestingValidationError("项目名称和负责人不能为空");
    const catalog = await this.repository.listTargets();
    const targetIds = input.targets ?? catalog.filter(target => input.apps?.includes(target.name)).map(target => target.id);
    const existingProjects = await this.repository.listProjects();
    const timestamp = now();
    const name = canonicalProjectGroup(input.name);
    if (existingProjects.some(project => project.name === name)) {
      throw new ReleaseTestingValidationError("项目集已存在，请直接创建测试任务");
    }
    const baseId = `project-${slug(name)}`;
    const id = existingProjects.some(project => project.id === baseId) ? `${baseId}-${randomUUID().slice(0, 8)}` : baseId;
    const project: DeliveryProject = {
      id, name, owner: input.owner.trim(),
      apps: targetNames(validTargets(targetIds, catalog), catalog), targets: validTargets(targetIds, catalog), devices: input.devices ?? [], status: "active", createdAt: timestamp, updatedAt: timestamp,
      sortOrder: existingProjects.length,
    };
    await this.repository.saveProject(project);
    return project;
  }

  async deleteTarget(id: string): Promise<SoftwareTarget[]> {
    const targets = await this.repository.listTargets();
    if (!targets.some(target => target.id === id)) throw new ReleaseTestingValidationError("适配对象不存在");
    const remaining = targets.filter(target => target.id !== id);
    if (remaining.length === 0) throw new ReleaseTestingValidationError("至少保留一个适配对象");
    await this.repository.saveTargets(remaining);
    return remaining;
  }

  async createCandidate(input: { projectId: string; title: string; version?: string; owner: string; testSupports?: string[]; developers?: string[]; priority?: TestPriority; plannedSubmitDate?: string; plannedCompletionDate?: string; actualCompletionDate?: string; linkedApps?: string[]; linkedTargets?: string[]; linkedDevices?: string[]; attachment?: Omit<TaskAttachment, "id" | "candidateId" | "createdAt"> }): Promise<ReleaseCandidate> {
    await this.ensureCanonicalProjects();
    const projects = await this.repository.listProjects();
    const project = projects.find(item => item.id === input.projectId);
    if (!project) throw new ReleaseTestingValidationError("主项目不存在");
    if (!input.title?.trim() || !input.owner?.trim()) throw new ReleaseTestingValidationError("测试任务标题和测试主责不能为空");
    const plannedSubmitDate = validDate(input.plannedSubmitDate, "预计提测日期");
    const plannedCompletionDate = validDate(input.plannedCompletionDate, "预计完成日期");
    const actualCompletionDate = validDate(input.actualCompletionDate, "实际完成日期");
    const catalog = await this.repository.listTargets();
    const projectTargets = project.targets ?? [];
    const targetIds = input.linkedTargets ?? catalog.filter(target => input.linkedApps?.includes(target.name)).map(target => target.id).filter(id => projectTargets.includes(id));
    const normalizedTargets = validTargets(targetIds.length ? targetIds : projectTargets, catalog);
    const existingCandidates = (await this.repository.listCandidates()).filter(candidate => candidate.projectId === project.id);
    const timestamp = now();
    const attachmentId = input.attachment ? randomUUID() : undefined;
    const candidate: ReleaseCandidate = {
      id: randomUUID(), projectId: project.id, title: input.title.trim(), version: input.version?.trim() ?? "",
      owner: input.owner.trim(), testSupports: cleanPeople(input.testSupports), developers: cleanPeople(input.developers), priority: validPriority(input.priority),
      ...(plannedSubmitDate ? { plannedSubmitDate } : {}), ...(plannedCompletionDate ? { plannedCompletionDate } : {}), ...(actualCompletionDate ? { actualCompletionDate } : {}),
      ...(attachmentId ? { submissionAttachmentId: attachmentId } : {}), linkedApps: targetNames(normalizedTargets, catalog), linkedTargets: normalizedTargets, linkedDevices: input.linkedDevices ?? project.devices,
      currentStage: "test-environment", currentState: "to-submit", status: "not-started", stages: stageMap("test-environment"), blockers: [], evidenceCount: 0,
      coverage: { done: 0, total: 0 }, sortOrder: existingCandidates.length, updatedAt: timestamp, createdAt: timestamp,
    };
    candidate.targetProgress = Object.fromEntries(normalizedTargets.map(targetId => [targetId, platformProgressFrom(candidate)]));
    await this.repository.saveCandidate(candidate);
    if (input.attachment && attachmentId) await this.repository.saveAttachment({ ...input.attachment, id: attachmentId, candidateId: candidate.id, createdAt: timestamp });
    return candidate;
  }

  async updateCandidate(id: string, input: {
    title?: string;
    version?: string;
    owner?: string;
    testSupports?: string[];
    developers?: string[];
    priority?: TestPriority;
    plannedSubmitDate?: string;
    plannedCompletionDate?: string;
    actualCompletionDate?: string;
    linkedApps?: string[];
    linkedTargets?: string[];
    linkedDevices?: string[];
    currentStage?: WorkflowStage;
    currentState?: WorkflowState;
    status?: WorkflowStatus;
    blockers?: string[];
  }): Promise<ReleaseCandidate> {
    await this.ensureCanonicalProjects();
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    if (input.title !== undefined && !input.title.trim()) throw new ReleaseTestingValidationError("测试任务标题不能为空");
    if (input.owner !== undefined && !input.owner.trim()) throw new ReleaseTestingValidationError("测试主责不能为空");
    if (input.priority !== undefined && !["P0", "P1", "P2", "P3"].includes(input.priority)) throw new ReleaseTestingValidationError("优先级无效");
    if (input.currentStage !== undefined && !STAGE_IDS.includes(input.currentStage)) throw new ReleaseTestingValidationError("测试阶段无效");
    if (input.currentState !== undefined && !Object.hasOwn(WORKFLOW_STATE_LABELS, input.currentState)) throw new ReleaseTestingValidationError("测试状态无效");
    if (input.status !== undefined && !["not-started", "on-track", "blocked", "awaiting-review", "completed"].includes(input.status)) {
      throw new ReleaseTestingValidationError("任务状态无效");
    }
    const timestamp = now();
    if (input.title !== undefined) candidate.title = input.title.trim();
    if (input.version !== undefined) candidate.version = input.version.trim();
    if (input.owner !== undefined) candidate.owner = input.owner.trim();
    if (input.testSupports !== undefined) candidate.testSupports = cleanPeople(input.testSupports);
    if (input.developers !== undefined) candidate.developers = cleanPeople(input.developers);
    if (input.priority !== undefined) candidate.priority = validPriority(input.priority);
    if (input.plannedSubmitDate !== undefined) candidate.plannedSubmitDate = validDate(input.plannedSubmitDate, "预计提测日期");
    if (input.plannedCompletionDate !== undefined) candidate.plannedCompletionDate = validDate(input.plannedCompletionDate, "预计完成日期");
    if (input.actualCompletionDate !== undefined) candidate.actualCompletionDate = validDate(input.actualCompletionDate, "实际完成日期");
    if (input.linkedApps !== undefined || input.linkedTargets !== undefined) {
      const catalog = await this.repository.listTargets();
      const targetIds = input.linkedTargets ?? catalog.filter(target => input.linkedApps?.includes(target.name)).map(target => target.id);
      candidate.linkedTargets = validTargets(targetIds, catalog);
      candidate.linkedApps = targetNames(candidate.linkedTargets, catalog);
      candidate.targetProgress = Object.fromEntries(progressEntries(candidate).filter(([targetId]) => candidate.linkedTargets.includes(targetId)));
    }
    if (!candidate.targetProgress || Object.keys(candidate.targetProgress).length !== candidate.linkedTargets.length) {
      candidate.targetProgress = Object.fromEntries(progressEntries(candidate));
    }
    if (input.linkedDevices !== undefined) candidate.linkedDevices = input.linkedDevices.map(value => value.trim()).filter(Boolean);
    if (input.blockers !== undefined) candidate.blockers = [...new Set(input.blockers.map(value => value.trim()).filter(Boolean))];
    if (input.currentState !== undefined && input.currentState !== candidate.currentState) {
      candidate.currentState = input.currentState;
      candidate.currentStage = WORKFLOW_STATE_STAGE[input.currentState];
      candidate.status = statusForState(input.currentState);
      if (PAUSED_STATES.has(input.currentState)) candidate.resumeState = candidate.resumeState ?? "testing";
      else candidate.resumeState = undefined;
      candidate.stages[candidate.currentStage].status = PAUSED_STATES.has(input.currentState) ? "blocked" : "in-progress";
    } else if (input.currentStage !== undefined && input.currentStage !== candidate.currentStage) {
      candidate.currentStage = input.currentStage;
      candidate.currentState = stateForStage(input.currentStage);
      if (candidate.stages[candidate.currentStage].status === "pending") {
        candidate.stages[candidate.currentStage].status = "in-progress";
      }
    }
    if (input.status !== undefined) candidate.status = input.status;
    if (candidate.currentState === "launched" && input.status === undefined) candidate.status = "completed";
    candidate.updatedAt = timestamp;
    await this.repository.saveCandidate(candidate);
    return candidate;
  }

  async advanceCandidate(id: string, input: { note?: string; status?: "on-track" | "blocked" | "awaiting-review"; targetId?: string }): Promise<ReleaseCandidate> {
    await this.ensureCanonicalProjects();
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    const timestamp = now();
    if (input.targetId !== undefined) {
      if (!candidate.linkedTargets.includes(input.targetId)) throw new ReleaseTestingValidationError("该平台不属于当前测试任务");
      candidate.targetProgress = Object.fromEntries(progressEntries(candidate));
      const progress = candidate.targetProgress[input.targetId];
      if (!progress) throw new ReleaseTestingValidationError("该平台没有可推进的状态");
      advanceProgress(progress, input);
      progress.updatedAt = timestamp;
      aggregatePlatformProgress(candidate);
    } else {
      advanceProgress(candidate, input);
      if (candidate.targetProgress) candidate.targetProgress = Object.fromEntries(progressEntries(candidate));
    }
    candidate.updatedAt = timestamp;
    await this.repository.saveCandidate(candidate);
    return candidate;
  }

  async reorderProjects(ids: string[]): Promise<DeliveryProject[]> {
    await this.ensureCanonicalProjects();
    const projects = await this.repository.listProjects();
    this.validateOrder(ids, projects.map(project => project.id), "项目集排序");
    const timestamp = now();
    const byId = new Map(projects.map(project => [project.id, project]));
    for (const [sortOrder, id] of ids.entries()) {
      const project = byId.get(id);
      if (!project) throw new ReleaseTestingValidationError("项目集排序包含未知项目");
      project.sortOrder = sortOrder;
      project.updatedAt = timestamp;
      await this.repository.saveProject(project);
    }
    return this.repository.listProjects();
  }

  async reorderCandidates(projectId: string, ids: string[]): Promise<ReleaseCandidate[]> {
    await this.ensureCanonicalProjects();
    const projects = await this.repository.listProjects();
    if (!projects.some(project => project.id === projectId)) throw new ReleaseTestingValidationError("主项目不存在");
    const candidates = (await this.repository.listCandidates()).filter(candidate => candidate.projectId === projectId);
    this.validateOrder(ids, candidates.map(candidate => candidate.id), "任务排序");
    const timestamp = now();
    const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
    for (const [sortOrder, id] of ids.entries()) {
      const candidate = byId.get(id);
      if (!candidate) throw new ReleaseTestingValidationError("任务排序包含未知任务");
      candidate.sortOrder = sortOrder;
      candidate.updatedAt = timestamp;
      await this.repository.saveCandidate(candidate);
    }
    return (await this.repository.listCandidates()).filter(candidate => candidate.projectId === projectId);
  }

  private validateOrder(ids: string[], expected: string[], label: string): void {
    if (ids.length !== expected.length || new Set(ids).size !== ids.length || ids.some(id => !expected.includes(id))) {
      const subject = label === "任务排序" ? "任务" : "项目集";
      throw new ReleaseTestingValidationError(`${label}必须包含当前全部${subject}且不能重复`);
    }
  }

  async addEvidence(id: string, input: { kind: EvidenceRecord["kind"]; title: string; source?: string }): Promise<EvidenceRecord> {
    await this.ensureCanonicalProjects();
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    if (!input.title?.trim()) throw new ReleaseTestingValidationError("证据标题不能为空");
    const evidence: EvidenceRecord = { id: randomUUID(), candidateId: id, kind: input.kind, title: input.title.trim(), source: input.source?.trim(), stage: candidate.currentStage, createdAt: now() };
    await this.repository.saveEvidence(evidence);
    candidate.evidenceCount += 1;
    candidate.stages[candidate.currentStage].evidenceCount += 1;
    candidate.updatedAt = evidence.createdAt;
    await this.repository.saveCandidate(candidate);
    return evidence;
  }

  async readAttachment(id: string): Promise<TaskAttachment> {
    const attachment = await this.repository.readAttachment(id);
    if (!attachment) throw new ReleaseTestingNotFoundError(id);
    return attachment;
  }
}
