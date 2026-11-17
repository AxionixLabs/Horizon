import type { SqlExecutor } from "../storage/database.js";
import { DEFAULT_TARGETS, type DeliveryProject, type EvidenceRecord, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget } from "./types.js";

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
      .map(value => structuredClone(value));
  }

  async findCandidate(id: string): Promise<ReleaseCandidate | undefined> {
    const value = this.candidates.get(id);
    return value ? structuredClone(value) : undefined;
  }

  async saveCandidate(candidate: ReleaseCandidate): Promise<void> {
    this.candidates.set(candidate.id, structuredClone(candidate));
  }

  async listEvidence(candidateId?: string): Promise<EvidenceRecord[]> {
    return [...this.evidence.values()]
      .filter(value => !candidateId || value.candidateId === candidateId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(value => structuredClone(value));
  }

  async saveEvidence(evidence: EvidenceRecord): Promise<void> {
    this.evidence.set(evidence.id, structuredClone(evidence));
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
    return result.rows.map(row => row.data);
  }

  async findCandidate(id: string): Promise<ReleaseCandidate | undefined> {
    const result = await this.database.query<CandidateRow>("SELECT data FROM release_testing_candidates WHERE id = $1", [id]);
    return result.rows[0]?.data;
  }

  async saveCandidate(candidate: ReleaseCandidate): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_candidates (id, project_id, data, updated_at)
      VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (id) DO UPDATE SET project_id = EXCLUDED.project_id,
      data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [candidate.id, candidate.projectId, JSON.stringify(candidate), candidate.updatedAt]);
  }

  async listEvidence(candidateId?: string): Promise<EvidenceRecord[]> {
    const result = candidateId
      ? await this.database.query<EvidenceRow>("SELECT data FROM release_testing_evidence WHERE candidate_id = $1 ORDER BY created_at DESC", [candidateId])
      : await this.database.query<EvidenceRow>("SELECT data FROM release_testing_evidence ORDER BY created_at DESC");
    return result.rows.map(row => row.data);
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
