import type { SqlExecutor } from "../storage/database.js";
import { DEFAULT_TARGETS, WORKFLOW_STAGES, WORKFLOW_STATE_LABELS, WORKFLOW_STATE_STAGE, type DeliveryProject, type EvidenceRecord, type PlatformProgress, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type TaskAttachment, type TaskAttachmentSummary, type WorkflowStage, type WorkflowState, type WorkflowStatus } from "./types.js";

const LEGACY_STAGE_MAP: Record<string, WorkflowStage> = {
  "requirements-review": "test-environment",
  "test-design": "test-environment",
  development: "test-environment",
  "single-device": "test-environment",
  compatibility: "test-environment",
  tf: "pre-release",
  "store-readiness": "install-verification",
  "release-gate": "release-review",
  launched: "release-review",
};

function legacyState(stage: string, status: string | undefined): WorkflowState {
  if (stage === "launched" || status === "completed") return "launched";
  if (stage === "release-gate" || status === "awaiting-review") return "review";
  if (status === "blocked") return stage === "tf" || stage === "store-readiness" ? "pre-release-paused" : "test-paused";
  if (stage === "requirements-review") return status === "not-started" ? "to-submit" : "ready-to-test";
  if (stage === "test-design" || stage === "development" || stage === "single-device" || stage === "compatibility") return "testing";
  if (stage === "tf") return "pre-release-testing";
  if (stage === "store-readiness") return "overwrite-verification";
  return "ready-to-test";
}

function normalizeState(value: unknown, stage: string, status: string | undefined): WorkflowState {
  return typeof value === "string" && Object.hasOwn(WORKFLOW_STATE_LABELS, value) ? value as WorkflowState : legacyState(stage, status);
}

function orderValue(value: { sortOrder?: number; updatedAt: string }): number {
  return typeof value.sortOrder === "number" && Number.isFinite(value.sortOrder) ? value.sortOrder : Number.MAX_SAFE_INTEGER;
}

function sortByOrder<T extends { id: string; sortOrder?: number; createdAt: string; updatedAt: string }>(left: T, right: T): number {
  return orderValue(left) - orderValue(right)
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id);
}

function normalizeProject(value: DeliveryProject): DeliveryProject {
  const { kind: _legacyKind, ...project } = value as DeliveryProject & { kind?: unknown };
  return project;
}

function normalizeCandidate(value: ReleaseCandidate): ReleaseCandidate {
  const { kind: _legacyKind, ...candidate } = value as ReleaseCandidate & { kind?: unknown };
  const raw = candidate as unknown as { currentStage?: unknown; currentState?: unknown; resumeState?: unknown; status?: unknown; stages?: Record<string, StageCheckpoint>; targetProgress?: Record<string, Partial<PlatformProgress>> };
  const rawStage = typeof raw.currentStage === "string" ? raw.currentStage : "requirements-review";
  const status = typeof raw.status === "string" ? raw.status : undefined;
  const currentState = normalizeState(raw.currentState, rawStage, status);
  const currentStage = WORKFLOW_STATE_STAGE[currentState];
  const normalizedStatus: WorkflowStatus = currentState.endsWith("paused") ? "blocked" : currentState === "review" ? "awaiting-review" : currentState === "launched" ? "completed" : currentState === "to-submit" ? "not-started" : status === "blocked" || status === "awaiting-review" || status === "completed" || status === "not-started" || status === "on-track" ? status : "on-track";
  const stageIndex = WORKFLOW_STAGES.findIndex(stageItem => stageItem.id === currentStage);
  const stages = Object.fromEntries(WORKFLOW_STAGES.map((stageItem, index) => {
    const oldCheckpoint = raw.stages?.[stageItem.id];
    const evidenceCount = Object.entries(raw.stages ?? {}).filter(([id]) => (LEGACY_STAGE_MAP[id] ?? id) === stageItem.id).reduce((sum, [, checkpoint]) => sum + (checkpoint?.evidenceCount ?? 0), 0);
    return [stageItem.id, oldCheckpoint && LEGACY_STAGE_MAP[stageItem.id] === undefined ? oldCheckpoint : {
      status: index < stageIndex ? "passed" : index === stageIndex ? (currentState.endsWith("paused") ? "blocked" : "in-progress") : "pending",
      evidenceCount,
    }];
  })) as Record<WorkflowStage, StageCheckpoint>;
  const targetProgress = Object.fromEntries((value.linkedTargets ?? []).map(targetId => {
    const stored = raw.targetProgress?.[targetId];
    const progress = stored && typeof stored === "object" ? stored : {};
    return [targetId, {
      currentStage: progress.currentStage && WORKFLOW_STAGES.some(stageItem => stageItem.id === progress.currentStage) ? progress.currentStage : currentStage,
      currentState: progress.currentState && Object.hasOwn(WORKFLOW_STATE_LABELS, progress.currentState) ? progress.currentState : currentState,
      resumeState: progress.resumeState && Object.hasOwn(WORKFLOW_STATE_LABELS, progress.resumeState) ? progress.resumeState : undefined,
      status: progress.status && ["not-started", "on-track", "blocked", "awaiting-review", "completed"].includes(progress.status) ? progress.status : normalizedStatus,
      stages: progress.stages && typeof progress.stages === "object" ? progress.stages : structuredClone(stages),
      blockers: Array.isArray(progress.blockers) ? progress.blockers.filter((item): item is string => typeof item === "string") : [],
      evidenceCount: typeof progress.evidenceCount === "number" ? progress.evidenceCount : 0,
      updatedAt: typeof progress.updatedAt === "string" ? progress.updatedAt : value.updatedAt,
    } satisfies PlatformProgress];
  }));
  const priority = candidate.priority === "P0" || candidate.priority === "P1" || candidate.priority === "P2" || candidate.priority === "P3" ? candidate.priority : "P1";
  const testSupports = Array.isArray(candidate.testSupports) ? candidate.testSupports.filter(value => typeof value === "string") : [];
  const developers = Array.isArray(candidate.developers) ? candidate.developers.filter(value => typeof value === "string") : [];
  return { ...candidate, priority, testSupports, developers, currentStage, currentState, status: normalizedStatus, resumeState: typeof raw.resumeState === "string" && Object.hasOwn(WORKFLOW_STATE_LABELS, raw.resumeState) ? raw.resumeState as WorkflowState : undefined, stages, targetProgress };
}

function normalizeEvidence(value: EvidenceRecord): EvidenceRecord {
  const stage = LEGACY_STAGE_MAP[value.stage] ?? value.stage;
  return { ...value, stage };
}

export class InMemoryReleaseTestingRepository implements ReleaseTestingRepository {
  private readonly projects = new Map<string, DeliveryProject>();
  private readonly candidates = new Map<string, ReleaseCandidate>();
  private readonly evidence = new Map<string, EvidenceRecord>();
  private readonly attachments = new Map<string, TaskAttachment>();
  private targets: SoftwareTarget[] = structuredClone(DEFAULT_TARGETS);

  async listProjects(): Promise<DeliveryProject[]> {
    return [...this.projects.values()].sort(sortByOrder).map(value => structuredClone(normalizeProject(value)));
  }

  async saveProject(project: DeliveryProject): Promise<void> {
    this.projects.set(project.id, structuredClone(normalizeProject(project)));
  }

  async deleteProject(id: string): Promise<void> {
    this.projects.delete(id);
  }

  async listCandidates(): Promise<ReleaseCandidate[]> {
    return [...this.candidates.values()]
      .sort(sortByOrder)
      .map(value => structuredClone(normalizeCandidate(value)));
  }

  async findCandidate(id: string): Promise<ReleaseCandidate | undefined> {
    const value = this.candidates.get(id);
    return value ? structuredClone(normalizeCandidate(value)) : undefined;
  }

  async saveCandidate(candidate: ReleaseCandidate): Promise<void> {
    this.candidates.set(candidate.id, structuredClone(normalizeCandidate(candidate)));
  }

  async listEvidence(candidateId?: string): Promise<EvidenceRecord[]> {
    return [...this.evidence.values()]
      .filter(value => !candidateId || value.candidateId === candidateId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(value => structuredClone(normalizeEvidence(value)));
  }

  async saveEvidence(evidence: EvidenceRecord): Promise<void> {
    this.evidence.set(evidence.id, structuredClone(normalizeEvidence(evidence)));
  }

  async listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]> {
    return [...this.attachments.values()].filter(value => !candidateId || value.candidateId === candidateId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ data: _data, ...summary }) => structuredClone(summary));
  }

  async saveAttachment(attachment: TaskAttachment): Promise<void> { this.attachments.set(attachment.id, { ...attachment, data: Buffer.from(attachment.data) }); }

  async readAttachment(id: string): Promise<TaskAttachment | undefined> {
    const value = this.attachments.get(id);
    return value ? { ...value, data: Buffer.from(value.data) } : undefined;
  }

  async listTargets(): Promise<SoftwareTarget[]> { return structuredClone(this.targets); }
  async saveTargets(targets: SoftwareTarget[]): Promise<void> { this.targets = structuredClone(targets); }
}

interface ProjectRow { data: DeliveryProject }
interface CandidateRow { data: ReleaseCandidate }
interface EvidenceRow { data: EvidenceRecord }
interface AttachmentRow { id: string; candidate_id: string; file_name: string; media_type: string; size: number; data: Buffer; created_at: string }
interface SettingsRow { data: SoftwareTarget[] }

export class PostgresReleaseTestingRepository implements ReleaseTestingRepository {
  constructor(private readonly database: SqlExecutor) {}

  async listProjects(): Promise<DeliveryProject[]> {
    const result = await this.database.query<ProjectRow>("SELECT data FROM release_testing_projects");
    return result.rows.map(row => normalizeProject(row.data)).sort(sortByOrder);
  }

  async saveProject(project: DeliveryProject): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_projects (id, data, updated_at)
      VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [project.id, JSON.stringify(normalizeProject(project)), project.updatedAt]);
  }

  async deleteProject(id: string): Promise<void> {
    await this.database.query("DELETE FROM release_testing_projects WHERE id = $1", [id]);
  }

  async listCandidates(): Promise<ReleaseCandidate[]> {
    const result = await this.database.query<CandidateRow>("SELECT data FROM release_testing_candidates");
    return result.rows.map(row => normalizeCandidate(row.data)).sort(sortByOrder);
  }

  async findCandidate(id: string): Promise<ReleaseCandidate | undefined> {
    const result = await this.database.query<CandidateRow>("SELECT data FROM release_testing_candidates WHERE id = $1", [id]);
    return result.rows[0]?.data ? normalizeCandidate(result.rows[0].data) : undefined;
  }

  async saveCandidate(candidate: ReleaseCandidate): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_candidates (id, project_id, data, updated_at)
      VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (id) DO UPDATE SET project_id = EXCLUDED.project_id,
      data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [candidate.id, candidate.projectId, JSON.stringify(normalizeCandidate(candidate)), candidate.updatedAt]);
  }

  async listEvidence(candidateId?: string): Promise<EvidenceRecord[]> {
    const result = candidateId
      ? await this.database.query<EvidenceRow>("SELECT data FROM release_testing_evidence WHERE candidate_id = $1 ORDER BY created_at DESC", [candidateId])
      : await this.database.query<EvidenceRow>("SELECT data FROM release_testing_evidence ORDER BY created_at DESC");
    return result.rows.map(row => normalizeEvidence(row.data));
  }

  async saveEvidence(evidence: EvidenceRecord): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_evidence (id, candidate_id, data, created_at)
      VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
    [evidence.id, evidence.candidateId, JSON.stringify(evidence), evidence.createdAt]);
  }

  async listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]> {
    const result = candidateId
      ? await this.database.query<AttachmentRow>("SELECT id, candidate_id, file_name, media_type, size, created_at FROM release_testing_attachments WHERE candidate_id = $1 ORDER BY created_at DESC", [candidateId])
      : await this.database.query<AttachmentRow>("SELECT id, candidate_id, file_name, media_type, size, created_at FROM release_testing_attachments ORDER BY created_at DESC");
    return result.rows.map(row => ({ id: row.id, candidateId: row.candidate_id, fileName: row.file_name, mediaType: row.media_type, size: Number(row.size), createdAt: row.created_at }));
  }

  async saveAttachment(attachment: TaskAttachment): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_attachments (id, candidate_id, file_name, media_type, size, data, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO UPDATE SET file_name = EXCLUDED.file_name,
      media_type = EXCLUDED.media_type, size = EXCLUDED.size, data = EXCLUDED.data`,
    [attachment.id, attachment.candidateId, attachment.fileName, attachment.mediaType, attachment.size, attachment.data, attachment.createdAt]);
  }

  async readAttachment(id: string): Promise<TaskAttachment | undefined> {
    const result = await this.database.query<AttachmentRow>("SELECT id, candidate_id, file_name, media_type, size, data, created_at FROM release_testing_attachments WHERE id = $1", [id]);
    const row = result.rows[0];
    return row ? { id: row.id, candidateId: row.candidate_id, fileName: row.file_name, mediaType: row.media_type, size: Number(row.size), data: Buffer.from(row.data), createdAt: row.created_at } : undefined;
  }

  async listTargets(): Promise<SoftwareTarget[]> {
    const result = await this.database.query<SettingsRow>("SELECT data FROM release_testing_settings WHERE key = 'targets'");
    return result.rows[0]?.data ?? structuredClone(DEFAULT_TARGETS);
  }

  async saveTargets(targets: SoftwareTarget[]): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('targets', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [JSON.stringify(targets)]);
  }
}
