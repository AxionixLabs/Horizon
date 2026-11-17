import { randomUUID } from "node:crypto";
import { DEFAULT_TARGETS, type DeliveryProject, type DeliveryProjectKind, type EvidenceRecord, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type WorkflowBoard, type WorkflowStage, type WorkflowStatus } from "./types.js";

export const WORKFLOW_STAGES: WorkflowBoard["stages"] = [
  { id: "requirements-review", label: "需求评审", shortLabel: "需求" },
  { id: "test-design", label: "测试设计", shortLabel: "设计" },
  { id: "development", label: "研发开发", shortLabel: "开发" },
  { id: "single-device", label: "单机验证", shortLabel: "单机" },
  { id: "compatibility", label: "多机型兼容", shortLabel: "兼容" },
  { id: "tf", label: "TF 验证", shortLabel: "TF" },
  { id: "store-readiness", label: "上架前验证", shortLabel: "上架" },
  { id: "release-gate", label: "主管复核", shortLabel: "门禁" },
  { id: "launched", label: "已上线", shortLabel: "上线" },
];

const STAGE_IDS = WORKFLOW_STAGES.map(stage => stage.id);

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
        readyToLaunch: candidates.filter(candidate => candidate.currentStage === "release-gate" && candidate.status !== "blocked").length,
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

  async createCandidate(input: { projectId: string; title: string; version: string; owner: string; linkedApps?: string[]; linkedTargets?: string[]; linkedDevices?: string[] }): Promise<ReleaseCandidate> {
    const projects = await this.repository.listProjects();
    const project = projects.find(item => item.id === input.projectId);
    if (!project) throw new ReleaseTestingValidationError("主项目不存在");
    if (!input.title?.trim() || !input.version?.trim() || !input.owner?.trim()) throw new ReleaseTestingValidationError("候选标题、版本和负责人不能为空");
    const catalog = await this.repository.listTargets();
    const projectTargets = project.targets ?? [];
    const targetIds = input.linkedTargets ?? catalog.filter(target => input.linkedApps?.includes(target.name)).map(target => target.id).filter(id => projectTargets.includes(id));
    const normalizedTargets = validTargets(targetIds.length ? targetIds : projectTargets, catalog);
    const timestamp = now();
    const candidate: ReleaseCandidate = {
      id: randomUUID(), projectId: project.id, title: input.title.trim(), version: input.version.trim(), kind: project.kind,
      owner: input.owner.trim(), linkedApps: targetNames(normalizedTargets, catalog), linkedTargets: normalizedTargets, linkedDevices: input.linkedDevices ?? project.devices,
      currentStage: "requirements-review", status: "on-track", stages: stageMap("requirements-review"), blockers: [], evidenceCount: 0,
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
    status?: WorkflowStatus;
    blockers?: string[];
  }): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    if (input.title !== undefined && !input.title.trim()) throw new ReleaseTestingValidationError("测试任务标题不能为空");
    if (input.version !== undefined && !input.version.trim()) throw new ReleaseTestingValidationError("版本或批次不能为空");
    if (input.owner !== undefined && !input.owner.trim()) throw new ReleaseTestingValidationError("测试负责人不能为空");
    if (input.currentStage !== undefined && !STAGE_IDS.includes(input.currentStage)) throw new ReleaseTestingValidationError("测试阶段无效");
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
    if (input.currentStage !== undefined && input.currentStage !== candidate.currentStage) {
      candidate.currentStage = input.currentStage;
      if (candidate.currentStage !== "launched" && candidate.stages[candidate.currentStage].status === "pending") {
        candidate.stages[candidate.currentStage].status = "in-progress";
      }
    }
    if (input.status !== undefined) candidate.status = input.status;
    if (candidate.currentStage === "launched" && input.status === undefined) candidate.status = "completed";
    candidate.updatedAt = timestamp;
    await this.repository.saveCandidate(candidate);
    return candidate;
  }

  async advanceCandidate(id: string, input: { note?: string; status?: "on-track" | "blocked" | "awaiting-review" }): Promise<ReleaseCandidate> {
    const candidate = await this.repository.findCandidate(id);
    if (!candidate) throw new ReleaseTestingNotFoundError(id);
    const currentIndex = STAGE_IDS.indexOf(candidate.currentStage);
    if (currentIndex < 0) throw new ReleaseTestingValidationError("当前阶段无效");
    const timestamp = now();
    const current = candidate.stages[candidate.currentStage];
    current.status = input.status === "blocked" ? "blocked" : "passed";
    current.note = input.note?.trim() || current.note;
    current.decidedAt = timestamp;
    if (input.status === "blocked") {
      candidate.status = "blocked";
      if (input.note?.trim() && !candidate.blockers.includes(input.note.trim())) candidate.blockers.push(input.note.trim());
    } else if (currentIndex < STAGE_IDS.length - 1) {
      const nextStage = STAGE_IDS[currentIndex + 1]!;
      candidate.currentStage = nextStage;
      candidate.stages[nextStage].status = "in-progress";
      candidate.status = nextStage === "launched" ? "completed" : input.status === "awaiting-review" ? "awaiting-review" : "on-track";
    } else {
      candidate.currentStage = "launched";
      candidate.status = "completed";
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
