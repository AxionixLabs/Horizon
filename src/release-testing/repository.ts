import type { SqlExecutor } from "../storage/database.js";
import { DEFAULT_TARGETS, WORKFLOW_STAGES, WORKFLOW_STATE_LABELS, WORKFLOW_STATE_STAGE, type DeliveryProject, type EvidenceRecord, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type WorkflowStage, type WorkflowState, type WorkflowStatus } from "./types.js";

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

function normalizeCandidate(value: ReleaseCandidate): ReleaseCandidate {
  const raw = value as unknown as { currentStage?: unknown; currentState?: unknown; resumeState?: unknown; status?: unknown; stages?: Record<string, StageCheckpoint> };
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
  return { ...value, currentStage, currentState, status: normalizedStatus, resumeState: typeof raw.resumeState === "string" && Object.hasOwn(WORKFLOW_STATE_LABELS, raw.resumeState) ? raw.resumeState as WorkflowState : undefined, stages };
}

function normalizeEvidence(value: EvidenceRecord): EvidenceRecord {
  const stage = LEGACY_STAGE_MAP[value.stage] ?? value.stage;
  return { ...value, stage };
}

export class InMemoryReleaseTestingRepository implements ReleaseTestingRepository {
  private readonly projects = new Map<string, DeliveryProject>();
  private readonly candidates = new Map<string, ReleaseCandidate>();
  private readonly evidence = new Map<string, EvidenceRecord>();
  private targets: SoftwareTarget[] = structuredClone(DEFAULT_TARGETS);

  async listProjects(): Promise<DeliveryProject[]> {
    return [...this.projects.values()].map(value => structuredClone(value));
  }

  async saveProject(project: DeliveryProject): Promise<void> {
    this.projects.set(project.id, structuredClone(project));
  }

  async listCandidates(): Promise<ReleaseCandidate[]> {
    return [...this.candidates.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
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

  async listTargets(): Promise<SoftwareTarget[]> { return structuredClone(this.targets); }
  async saveTargets(targets: SoftwareTarget[]): Promise<void> { this.targets = structuredClone(targets); }
}

interface ProjectRow { data: DeliveryProject }
interface CandidateRow { data: ReleaseCandidate }
interface EvidenceRow { data: EvidenceRecord }
interface SettingsRow { data: SoftwareTarget[] }

export class PostgresReleaseTestingRepository implements ReleaseTestingRepository {
  constructor(private readonly database: SqlExecutor) {}

  async listProjects(): Promise<DeliveryProject[]> {
    const result = await this.database.query<ProjectRow>("SELECT data FROM release_testing_projects ORDER BY updated_at DESC");
    return result.rows.map(row => row.data);
  }

  async saveProject(project: DeliveryProject): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_projects (id, data, updated_at)
      VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [project.id, JSON.stringify(project), project.updatedAt]);
  }

  async listCandidates(): Promise<ReleaseCandidate[]> {
    const result = await this.database.query<CandidateRow>("SELECT data FROM release_testing_candidates ORDER BY updated_at DESC");
    return result.rows.map(row => normalizeCandidate(row.data));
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

  async listTargets(): Promise<SoftwareTarget[]> {
    const result = await this.database.query<SettingsRow>("SELECT data FROM release_testing_settings WHERE key = 'targets'");
    return result.rows[0]?.data ?? structuredClone(DEFAULT_TARGETS);
  }

  async saveTargets(targets: SoftwareTarget[]): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('targets', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [JSON.stringify(targets)]);
  }
}
