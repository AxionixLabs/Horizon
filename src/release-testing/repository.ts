import type { SqlExecutor } from "../storage/database.js";
import { DEFAULT_TARGETS, TASK_TYPES, WORKFLOW_STAGES, type DeliveryProject, type EvidenceRecord, type PlatformProgress, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type StageCheckpoint, type TaskAttachment, type TaskAttachmentSummary, type TaskType, type WorkflowProgress } from "./types.js";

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
  const currentProgress = candidate.currentProgress;
  const checkpoints = candidate.checkpoints;
  const targetProgress = Object.fromEntries((candidate.linkedTargets ?? []).map(targetId => {
    const stored = candidate.targetProgress?.[targetId];
    const progress = stored && typeof stored === "object" ? stored : undefined;
    return [targetId, progress ? {
      currentProgress: progress.currentProgress,
      progressStatus: progress.progressStatus,
      checkpoints: progress.checkpoints,
      blockers: Array.isArray(progress.blockers) ? progress.blockers.filter((item): item is string => typeof item === "string") : [],
      evidenceCount: typeof progress.evidenceCount === "number" ? progress.evidenceCount : 0,
      updatedAt: typeof progress.updatedAt === "string" ? progress.updatedAt : candidate.updatedAt,
    } satisfies PlatformProgress : {
      currentProgress,
      progressStatus: candidate.progressStatus,
      checkpoints: structuredClone(checkpoints),
      blockers: [...candidate.blockers],
      evidenceCount: candidate.evidenceCount,
      updatedAt: candidate.updatedAt,
    }];
  }));
  const priority = candidate.priority === "P0" || candidate.priority === "P1" || candidate.priority === "P2" || candidate.priority === "P3" ? candidate.priority : "P1";
  const taskType = TASK_TYPES.includes(candidate.taskType as TaskType) ? candidate.taskType as TaskType : "需求测试";
  const testSupports = Array.isArray(candidate.testSupports) ? candidate.testSupports.filter(value => typeof value === "string") : [];
  const developers = Array.isArray(candidate.developers) ? candidate.developers.filter(value => typeof value === "string") : [];
  return { ...candidate, taskType, priority, testSupports, developers, currentProgress, checkpoints, targetProgress };
}

function normalizeEvidence(value: EvidenceRecord): EvidenceRecord {
  return { ...value };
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
