import { randomUUID } from "node:crypto";
import { DEFAULT_TARGETS, WORKFLOW_STAGES, WORKFLOW_STATE_LABELS, WORKFLOW_STATE_STAGE, type DeliveryProject, type DeliveryProjectKind, type EvidenceRecord, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type WorkflowBoard, type WorkflowStage, type WorkflowState, type WorkflowStatus } from "./types.js";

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

function stageMap(currentStage: WorkflowStage): Record<WorkflowStage, StageCheckpoint> {
  const index = STAGE_IDS.indexOf(currentStage);
  return Object.fromEntries(STAGE_IDS.map((stage, stageIndex) => [stage, {
    status: stageIndex < index ? "passed" : stageIndex === index ? "in-progress" : "pending",
    evidenceCount: 0,
  }])) as Record<WorkflowStage, StageCheckpoint>;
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

function now(): string { return new Date().toISOString(); }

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
  constructor(private readonly repository: ReleaseTestingRepository) {}

  async board(): Promise<WorkflowBoard> {
    const [projects, candidates, evidence, targets] = await Promise.all([
      this.repository.listProjects(), this.repository.listCandidates(), this.repository.listEvidence(), this.repository.listTargets(),
    ]);
    return {
      stages: WORKFLOW_STAGES,
      projects,
      candidates,
      evidence,
      targets,
      metrics: {
        activeCandidates: candidates.filter(candidate => candidate.status !== "completed").length,
        blockedCandidates: candidates.filter(candidate => candidate.status === "blocked").length,
        awaitingReview: candidates.filter(candidate => candidate.status === "awaiting-review").length,
        readyToLaunch: candidates.filter(candidate => candidate.currentState === "review" && candidate.status !== "blocked").length,
      },
    };
  }

  async createProject(input: { name: string; kind: DeliveryProjectKind; owner: string; apps?: string[]; targets?: string[]; devices?: string[] }): Promise<DeliveryProject> {
    if (!input.name?.trim() || !input.owner?.trim()) throw new ReleaseTestingValidationError("项目名称和负责人不能为空");
    if (input.kind !== "hardware" && input.kind !== "software") throw new ReleaseTestingValidationError("项目类型无效");
    const catalog = await this.repository.listTargets();
    const targetIds = input.targets ?? catalog.filter(target => input.apps?.includes(target.name)).map(target => target.id);
    const timestamp = now();
    const project: DeliveryProject = {
      id: `${input.kind}-${slug(input.name)}`,
      name: input.name.trim(), kind: input.kind, owner: input.owner.trim(),
      apps: targetNames(validTargets(targetIds, catalog), catalog), targets: validTargets(targetIds, catalog), devices: input.devices ?? [], status: "active", createdAt: timestamp, updatedAt: timestamp,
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

  async createCandidate(input: { projectId: string; title: string; version?: string; owner: string; linkedApps?: string[]; linkedTargets?: string[]; linkedDevices?: string[] }): Promise<ReleaseCandidate> {
    const projects = await this.repository.listProjects();
    const project = projects.find(item => item.id === input.projectId);
    if (!project) throw new ReleaseTestingValidationError("主项目不存在");
    if (!input.title?.trim() || !input.owner?.trim()) throw new ReleaseTestingValidationError("候选标题和负责人不能为空");
    const catalog = await this.repository.listTargets();
    const projectTargets = project.targets ?? [];
    const targetIds = input.linkedTargets ?? catalog.filter(target => input.linkedApps?.includes(target.name)).map(target => target.id).filter(id => projectTargets.includes(id));
    const normalizedTargets = validTargets(targetIds.length ? targetIds : projectTargets, catalog);
    const timestamp = now();
    const candidate: ReleaseCandidate = {
      id: randomUUID(), projectId: project.id, title: input.title.trim(), version: input.version?.trim() ?? "", kind: project.kind,
      owner: input.owner.trim(), linkedApps: targetNames(normalizedTargets, catalog), linkedTargets: normalizedTargets, linkedDevices: input.linkedDevices ?? project.devices,
      currentStage: "test-environment", currentState: "to-submit", status: "not-started", stages: stageMap("test-environment"), blockers: [], evidenceCount: 0,
      coverage: { done: 0, total: 0 }, updatedAt: timestamp, createdAt: timestamp,
    };
    await this.repository.saveCandidate(candidate);
    return candidate;
  }

  async updateCandidate(id: string, input: {
    title?: string;
    version?: string;
    owner?: string;
    linkedApps?: string[];
    linkedTargets?: string[];
    linkedDevices?: string[];
    currentStage?: WorkflowStage;
    currentState?: WorkflowState;
    status?: WorkflowStatus;
    blockers?: string[];
  }): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    if (input.title !== undefined && !input.title.trim()) throw new ReleaseTestingValidationError("测试任务标题不能为空");
    if (input.owner !== undefined && !input.owner.trim()) throw new ReleaseTestingValidationError("测试负责人不能为空");
    if (input.currentStage !== undefined && !STAGE_IDS.includes(input.currentStage)) throw new ReleaseTestingValidationError("测试阶段无效");
    if (input.currentState !== undefined && !Object.hasOwn(WORKFLOW_STATE_LABELS, input.currentState)) throw new ReleaseTestingValidationError("测试状态无效");
    if (input.status !== undefined && !["not-started", "on-track", "blocked", "awaiting-review", "completed"].includes(input.status)) {
      throw new ReleaseTestingValidationError("任务状态无效");
    }
    const timestamp = now();
    if (input.title !== undefined) candidate.title = input.title.trim();
    if (input.version !== undefined) candidate.version = input.version.trim();
    if (input.owner !== undefined) candidate.owner = input.owner.trim();
    if (input.linkedApps !== undefined || input.linkedTargets !== undefined) {
      const catalog = await this.repository.listTargets();
      const targetIds = input.linkedTargets ?? catalog.filter(target => input.linkedApps?.includes(target.name)).map(target => target.id);
      candidate.linkedTargets = validTargets(targetIds, catalog);
      candidate.linkedApps = targetNames(candidate.linkedTargets, catalog);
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

  async advanceCandidate(id: string, input: { note?: string; status?: "on-track" | "blocked" | "awaiting-review" }): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    const timestamp = now();
    const current = candidate.stages[candidate.currentStage];
    current.note = input.note?.trim() || current.note;
    current.decidedAt = timestamp;
    if (input.status === "blocked") {
      const pausedState: WorkflowState = candidate.currentStage === "pre-release" ? "pre-release-paused" : "test-paused";
      candidate.resumeState = candidate.currentState;
      candidate.currentState = pausedState;
      candidate.status = "blocked";
      current.status = "blocked";
      if (input.note?.trim() && !candidate.blockers.includes(input.note.trim())) candidate.blockers.push(input.note.trim());
    } else {
      if (PAUSED_STATES.has(candidate.currentState)) {
        candidate.currentState = candidate.resumeState ?? (candidate.currentStage === "pre-release" ? "pre-release-testing" : "testing");
        candidate.resumeState = undefined;
        candidate.status = "on-track";
        current.status = "in-progress";
      } else {
        const currentIndex = STATE_ORDER.indexOf(candidate.currentState);
        if (currentIndex < 0) throw new ReleaseTestingValidationError("当前流程状态无效");
        current.status = "passed";
        const nextState = STATE_ORDER[currentIndex + 1];
        if (!nextState) {
          current.status = "passed";
          candidate.currentState = "launched";
          candidate.currentStage = "release-review";
          candidate.status = "completed";
        } else {
          const previousStage = candidate.currentStage;
          candidate.currentState = nextState;
          candidate.currentStage = WORKFLOW_STATE_STAGE[nextState];
          current.status = candidate.currentStage === previousStage ? "in-progress" : "passed";
          candidate.stages[candidate.currentStage].status = "in-progress";
          candidate.status = statusForState(nextState);
          if (input.status === "awaiting-review") candidate.status = "awaiting-review";
        }
      }
    }
    candidate.updatedAt = timestamp;
    await this.repository.saveCandidate(candidate);
    return candidate;
  }

  async addEvidence(id: string, input: { kind: EvidenceRecord["kind"]; title: string; source?: string }): Promise<EvidenceRecord> {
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
}
