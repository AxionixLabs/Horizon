import { taskWorkflow } from "./workflow-profiles.js";
import { recordedParticipation, taskParticipation } from "./task-participation.js";
import type { SqlExecutor } from "../storage/database.js";
import { queryTaskPage, taskSignal, type TaskQueryScope, type TaskPage, type TaskSignal } from "./task-catalog.js";
import { TASK_FACTS_SQL, taskPageSql } from "./task-catalog-sql.js";
import { DEFAULT_COMPATIBILITY_MATRIX } from "./compatibility.js";
import { emptyTaskDefaults } from "./task-defaults.js";
import { defaultApplicationSettings, storedApplicationSettings, recentApplicationTasks, type ApplicationSettings, type ApplicationRecentTask } from "./application-settings.js";
import type { TaskDefaults } from "./types.js";
import type { ProjectBusiness } from "./project-business.js";
import { DEFAULT_TARGETS, type CompatibilitySystem, type DeliveryProject, type EvidenceRecord, type ReleaseCandidate, type ReleaseTestingRepository, type SoftwareTarget, type TaskAttachment, type TaskAttachmentSummary, type TestPersonnel } from "./types.js";

function orderValue(value: { sortOrder?: number; updatedAt: string }): number {
  return typeof value.sortOrder === "number" && Number.isFinite(value.sortOrder) ? value.sortOrder : Number.MAX_SAFE_INTEGER;
}

function sortByOrder<T extends { id: string; sortOrder?: number; createdAt: string; updatedAt: string }>(left: T, right: T): number {
  return orderValue(left) - orderValue(right)
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id);
}

export class InMemoryReleaseTestingRepository implements ReleaseTestingRepository {
  async personalActivity(query: Parameters<ReleaseTestingRepository["personalActivity"]>[0]) {
    const rows = [...this.evidence.values()].filter(entry => entry.kind === "task-change" && entry.activity?.actor.id === query.actorId
      && ["progress", "advance"].includes(entry.activity.type) && Date.parse(entry.createdAt) >= Date.parse(query.from) && Date.parse(entry.createdAt) < Date.parse(query.until))
      .filter(entry => {
        const task = this.candidates.get(entry.candidateId), activity = entry.activity;
        return task && this.projects.has(task.projectId) && taskParticipation(task.assignees, query.personnelId)
          && recordedParticipation(activity, query.personnelId, query.personnelUserId)
          && entry.targetId && task.linkedTargets.includes(entry.targetId)
          && (activity?.type === "progress" || activity?.type === "advance")
          && this.targets.some(target => target.id === entry.targetId && target.platform === activity.platform);
      })
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)).slice(0, query.limit);
    return structuredClone(rows.map(evidence => { const task = this.candidates.get(evidence.candidateId)!;
      return { evidence, taskId: task.id, taskTitle: task.title, projectId: task.projectId, projectName: this.projects.get(task.projectId)?.name ?? "", assignees: task.assignees }; }));
  }
  withPersonnelLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    const key = "personnel";
    const result = (this.pending.get(key) ?? Promise.resolve()).then(async () => {
      const personnel = structuredClone(this.personnel);
      try { return await run(this); }
      catch (error) {
        this.personnel = personnel; throw error;
      }
    });
    const settled = result.catch(() => undefined);
    this.pending.set(key, settled);
    return result.finally(() => { if (this.pending.get(key) === settled) this.pending.delete(key); });
  }
  withProjectCatalogLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    const key = "project-catalog";
    const result = (this.pending.get(key) ?? Promise.resolve()).then(async () => {
      const projects = structuredClone(this.projects), targets = structuredClone(this.targets), applicationSettings = structuredClone(this.applicationSettings);
      try { return await run(this); }
      catch (error) {
        this.projects.clear(); for (const [id, project] of projects) this.projects.set(id, project);
        this.targets = targets; this.applicationSettings = applicationSettings; throw error;
      }
    });
    const settled = result.catch(() => undefined);
    this.pending.set(key, settled);
    return result.finally(() => { if (this.pending.get(key) === settled) this.pending.delete(key); });
  }
  async queryTasks(scope: TaskQueryScope): Promise<TaskPage> { return queryTaskPage([...this.candidates.values()], scope, await this.listProjects()); }
  async listTaskSignals(): Promise<TaskSignal[]> { const projects = await this.listProjects(); return [...this.candidates.values()].sort(sortByOrder).map(task => taskSignal(task, taskWorkflow(task, projects))); }
  async latestProjectTasks(projectIds: readonly string[]) { return recentApplicationTasks([...this.candidates.values()], projectIds); }
  async taskOrder(projectId?: string) { return [...this.candidates.values()].filter(task => !projectId || task.projectId === projectId).sort(sortByOrder).map(({ id, projectId, sortOrder, createdAt, updatedAt }) => ({ id, projectId, sortOrder, createdAt, updatedAt })); }
  withTaskOrderLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    const key = "task-order";
    const result = (this.pending.get(key) ?? Promise.resolve()).then(() => run(this));
    const settled = result.catch(() => undefined);
    this.pending.set(key, settled);
    return result.finally(() => { if (this.pending.get(key) === settled) this.pending.delete(key); });
  }
  private readonly pending = new Map<string, Promise<unknown>>();
  withCandidateLock<T>(id: string, run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    const result = (this.pending.get(id) ?? Promise.resolve()).then(async () => {
      const before = await this.findCandidate(id);
      const attachments = [...this.attachments.values()].filter(value => value.candidateId === id);
      const evidence = [...this.evidence.values()].filter(value => value.candidateId === id);
      try { return await run(this); }
      catch (error) {
        if (before) this.candidates.set(id, before); else this.candidates.delete(id);
        for (const [key, value] of this.attachments) if (value.candidateId === id) this.attachments.delete(key);
        for (const value of attachments) this.attachments.set(value.id, value);
        for (const [key, value] of this.evidence) if (value.candidateId === id) this.evidence.delete(key);
        for (const value of evidence) this.evidence.set(value.id, value);
        throw error;
      }
    });
    this.pending.set(id, result);
    void result.finally(() => { if (this.pending.get(id) === result) this.pending.delete(id); }).catch(() => undefined);
    return result;
  }
  private readonly projects = new Map<string, DeliveryProject>();
  private readonly candidates = new Map<string, ReleaseCandidate>();
  private readonly evidence = new Map<string, EvidenceRecord>();
  private readonly attachments = new Map<string, TaskAttachment>();
  private targets: SoftwareTarget[] = structuredClone(DEFAULT_TARGETS);
  private compatibilityMatrix: CompatibilitySystem[] = structuredClone(DEFAULT_COMPATIBILITY_MATRIX);
  private personnel: TestPersonnel[] = [];
  private taskDefaults: TaskDefaults = emptyTaskDefaults();
  private applicationSettings: ApplicationSettings = defaultApplicationSettings();

  async listProjects(): Promise<DeliveryProject[]> {
    return [...this.projects.values()].sort(sortByOrder).map(value => ({ ...structuredClone(value), business: value.business ?? "app" }));
  }

  async saveProject(project: DeliveryProject): Promise<void> {
    this.projects.set(project.id, structuredClone(project));
  }

  async deleteProject(id: string): Promise<void> {
    this.projects.delete(id);
  }

  async listCandidates(): Promise<ReleaseCandidate[]> {
    return [...this.candidates.values()]
      .sort(sortByOrder)
      .map(value => structuredClone(value));
  }

  async pendingAssignments(limit: number): Promise<ReleaseCandidate[]> {
    return structuredClone([...this.candidates.values()].filter(task => task.assignmentNotice?.state === "confirmed").slice(0, limit));
  }

  async findCandidate(id: string): Promise<ReleaseCandidate | undefined> {
    const value = this.candidates.get(id);
    return value ? structuredClone(value) : undefined;
  }

  async saveCandidate(candidate: ReleaseCandidate): Promise<void> {
    this.candidates.set(candidate.id, structuredClone(candidate));
  }

  async deleteCandidate(id: string): Promise<void> {
    this.candidates.delete(id);
    for (const [key, value] of this.evidence) if (value.candidateId === id) this.evidence.delete(key);
    for (const [key, value] of this.attachments) if (value.candidateId === id) this.attachments.delete(key);
  }

  async listEvidence(candidateId?: string): Promise<EvidenceRecord[]> {
    return [...this.evidence.values()]
      .filter(value => !candidateId || value.candidateId === candidateId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(value => structuredClone(value));
  }

  async appendEvidence(evidence: EvidenceRecord): Promise<void> {
    if (!this.evidence.has(evidence.id)) this.evidence.set(evidence.id, structuredClone(evidence));
  }

  async listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]> {
    return [...this.attachments.values()].filter(value => !candidateId || value.candidateId === candidateId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ data: _data, ...summary }) => structuredClone(summary));
  }

  async countAttachments(candidateIds: readonly string[]): Promise<Record<string, number>> {
    const ids = new Set(candidateIds);
    return Object.fromEntries([...this.attachments.values()].filter(value => ids.has(value.candidateId))
      .reduce((counts, value) => counts.set(value.candidateId, (counts.get(value.candidateId) ?? 0) + 1), new Map<string, number>()));
  }

  async saveAttachment(attachment: TaskAttachment): Promise<void> { this.attachments.set(attachment.id, { ...structuredClone(attachment), data: Buffer.from(attachment.data) }); }

  async readAttachment(id: string): Promise<TaskAttachment | undefined> {
    const value = this.attachments.get(id);
    return value ? { ...structuredClone(value), data: Buffer.from(value.data) } : undefined;
  }

  async listTargets(): Promise<SoftwareTarget[]> { return structuredClone(this.targets); }
  async saveTargets(targets: SoftwareTarget[]): Promise<void> { this.targets = structuredClone(targets); }
  async listCompatibilityMatrix(): Promise<CompatibilitySystem[]> { return structuredClone(this.compatibilityMatrix); }
  async saveCompatibilityMatrix(matrix: CompatibilitySystem[]): Promise<void> { this.compatibilityMatrix = structuredClone(matrix); }
  async listPersonnel(): Promise<TestPersonnel[]> { return structuredClone(this.personnel); }
  async savePersonnel(personnel: TestPersonnel[]): Promise<void> { this.personnel = structuredClone(personnel); }
  async getTaskDefaults(): Promise<TaskDefaults> { return structuredClone(this.taskDefaults); }
  async getApplicationSettings(): Promise<ApplicationSettings> { return structuredClone(this.applicationSettings); }
  async saveApplicationSettings(links: ApplicationSettings): Promise<void> { this.applicationSettings = structuredClone(links); }
  async saveTaskDefaultRelatedIds(business: ProjectBusiness, relatedIds: string[]): Promise<void> { this.taskDefaults[business] = { relatedIds: [...relatedIds] }; }
}

interface ProjectRow { data: DeliveryProject }
interface CandidateRow { data: ReleaseCandidate }
interface EvidenceRow { data: EvidenceRecord }
interface AttachmentRow { id: string; candidate_id: string; file_name: string; media_type: string; size: number; data: Buffer; created_at: string; category?: TaskAttachment["category"]; target_id?: string; uploaded_by?: TaskAttachment["uploadedBy"] | null }
interface SettingsRow { data: SoftwareTarget[] }
interface CompatibilitySettingsRow { data: CompatibilitySystem[] }
interface PersonnelSettingsRow { data: TestPersonnel[] }

export class PostgresReleaseTestingRepository implements ReleaseTestingRepository {
  async personalActivity(query: Parameters<ReleaseTestingRepository["personalActivity"]>[0]) {
    const result = await this.database.query<Awaited<ReturnType<ReleaseTestingRepository["personalActivity"]>>[number]>(`
      SELECT e.data AS evidence, c.id AS "taskId", c.data->>'title' AS "taskTitle", c.project_id AS "projectId",
        COALESCE(p.data->>'name','') AS "projectName", c.data->'assignees' AS assignees
      FROM release_testing_evidence e JOIN release_testing_candidates c ON c.id=e.candidate_id
      JOIN release_testing_projects p ON p.id=c.project_id
      WHERE e.data->>'kind'='task-change' AND e.data->'activity'->'actor'->>'id'=$1
        AND e.data->'activity'->>'type' IN ('progress','advance') AND e.created_at >= $2::timestamptz AND e.created_at < $3::timestamptz
        AND $5::text <> '' AND (c.data->'assignees'->>'ownerId'=$5 OR COALESCE(c.data->'assignees'->'supportIds','[]'::jsonb) ? $5)
        AND $6::text <> '' AND e.data->'activity'->'workAttribution'->>'personnelId'=$5
        AND e.data->'activity'->'workAttribution'->>'userId'=$6
        AND e.data->'activity'->'workAttribution'->>'participation' IN ('owner','support')
        AND COALESCE(c.data->'linkedTargets','[]'::jsonb) ? (e.data->>'targetId')
        AND EXISTS (SELECT 1 FROM release_testing_settings s, jsonb_array_elements(s.data) t
          WHERE s.key='targets' AND t->>'id'=e.data->>'targetId' AND t->>'platform'=e.data->'activity'->>'platform')
      ORDER BY e.created_at,e.id LIMIT $4`, [query.actorId, query.from, query.until, query.limit, query.personnelId, query.personnelUserId]);
    return result.rows;
  }
  constructor(private readonly database: SqlExecutor & { withConnection?<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T> }, private readonly inTransaction = false) {}

  async withPersonnelLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    if (!this.database.withConnection) throw new Error("Personnel changes require a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["release-testing:personnel"]);
        const result = await run(new PostgresReleaseTestingRepository(client, true));
        await client.query("COMMIT"); return result;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    });
  }

  async withProjectCatalogLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    if (!this.database.withConnection) throw new Error("Project changes require a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["release-testing:project-catalog"]);
        const result = await run(new PostgresReleaseTestingRepository(client, true));
        await client.query("COMMIT"); return result;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    });
  }

  async queryTasks(scope: TaskQueryScope): Promise<TaskPage> {
    const query = taskPageSql(scope);
    return (await this.database.query<TaskPage>(query.text, query.values)).rows[0]!;
  }
  async listTaskSignals(): Promise<TaskSignal[]> {
    return (await this.database.query<TaskSignal>(`SELECT id, project_id AS "projectId", archived, completed, blocked, paused, ready,
      awaiting_review AS "awaitingReview", ready_to_launch AS "readyToLaunch" FROM (${TASK_FACTS_SQL}) source ORDER BY COALESCE((data->>'sortOrder')::double precision, 9007199254740991), data->>'createdAt', id`)).rows;
  }
  async latestProjectTasks(projectIds: readonly string[]): Promise<ApplicationRecentTask[]> {
    if (!projectIds.length) return [];
    return (await this.database.query<ApplicationRecentTask>(`SELECT DISTINCT ON (project_id)
      id, project_id AS "projectId", data->>'title' AS title, data->>'updatedAt' AS "updatedAt"
      FROM release_testing_candidates WHERE project_id = ANY($1::text[]) AND COALESCE(data->>'archivedAt', '') = ''
      ORDER BY project_id, data->>'updatedAt' DESC, id`, [projectIds])).rows;
  }
  async taskOrder(projectId?: string) {
    return (await this.database.query<Pick<ReleaseCandidate, "id" | "projectId" | "sortOrder" | "createdAt" | "updatedAt">>(`SELECT id, project_id AS "projectId", (data->>'sortOrder')::double precision AS "sortOrder", data->>'createdAt' AS "createdAt", data->>'updatedAt' AS "updatedAt"
      FROM release_testing_candidates ${projectId ? "WHERE project_id = $1" : ""} ORDER BY COALESCE((data->>'sortOrder')::double precision, 9007199254740991), data->>'createdAt', id`, projectId ? [projectId] : [])).rows;
  }

  async withTaskOrderLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    if (!this.database.withConnection) throw new Error("Task ordering requires a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["release-testing:task-order"]);
        const result = await run(new PostgresReleaseTestingRepository(client, true));
        await client.query("COMMIT"); return result;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    });
  }

  async withCandidateLock<T>(id: string, run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    if (this.inTransaction) { await this.database.query("SELECT id FROM release_testing_candidates WHERE id = $1 FOR UPDATE", [id]); return run(this); }
    if (!this.database.withConnection) throw new Error("Task changes require a transaction connection");
    return this.database.withConnection(async client => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT id FROM release_testing_candidates WHERE id = $1 FOR UPDATE", [id]);
        const result = await run(new PostgresReleaseTestingRepository(client, true));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
  }

  async deleteCandidate(id: string): Promise<void> {
    await this.database.query(`WITH removed_evidence AS (
      DELETE FROM release_testing_evidence WHERE candidate_id = $1
    ), removed_attachments AS (
      DELETE FROM release_testing_attachments WHERE candidate_id = $1
    ) DELETE FROM release_testing_candidates WHERE id = $1`, [id]);
  }

  async listProjects(): Promise<DeliveryProject[]> {
    const result = await this.database.query<ProjectRow>("SELECT data FROM release_testing_projects");
    return result.rows.map(row => ({ ...row.data, business: row.data.business ?? "app" })).sort(sortByOrder);
  }

  async saveProject(project: DeliveryProject): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_projects (id, data, updated_at)
      VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [project.id, JSON.stringify(project), project.updatedAt]);
  }

  async deleteProject(id: string): Promise<void> {
    await this.database.query("DELETE FROM release_testing_projects WHERE id = $1", [id]);
  }

  async listCandidates(): Promise<ReleaseCandidate[]> {
    const result = await this.database.query<CandidateRow>("SELECT data FROM release_testing_candidates");
    return result.rows.map(row => row.data).sort(sortByOrder);
  }

  async pendingAssignments(limit: number): Promise<ReleaseCandidate[]> {
    const result = await this.database.query<{ data: ReleaseCandidate }>("SELECT data FROM release_testing_candidates WHERE data->'assignmentNotice'->>'state' = 'confirmed' ORDER BY updated_at LIMIT $1", [limit]);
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

  async appendEvidence(evidence: EvidenceRecord): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_evidence (id, candidate_id, data, created_at)
      VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (id) DO NOTHING`,
    [evidence.id, evidence.candidateId, JSON.stringify(evidence), evidence.createdAt]);
  }

  async listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]> {
    const result = candidateId
      ? await this.database.query<AttachmentRow>("SELECT id, candidate_id, file_name, media_type, size, created_at, category, target_id, uploaded_by FROM release_testing_attachments WHERE candidate_id = $1 ORDER BY created_at DESC", [candidateId])
      : await this.database.query<AttachmentRow>("SELECT id, candidate_id, file_name, media_type, size, created_at, category, target_id, uploaded_by FROM release_testing_attachments ORDER BY created_at DESC");
    return result.rows.map(row => ({ id: row.id, candidateId: row.candidate_id, fileName: row.file_name, mediaType: row.media_type, size: Number(row.size), createdAt: row.created_at, ...(row.category ? { category: row.category } : {}), ...(row.target_id ? { targetId: row.target_id } : {}), ...(row.uploaded_by ? { uploadedBy: row.uploaded_by } : {}) }));
  }

  async saveAttachment(attachment: TaskAttachment): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_attachments (id, candidate_id, file_name, media_type, size, data, created_at, category, target_id, uploaded_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb) ON CONFLICT (id) DO UPDATE SET file_name = EXCLUDED.file_name,
      media_type = EXCLUDED.media_type, size = EXCLUDED.size, data = EXCLUDED.data, category = EXCLUDED.category, target_id = EXCLUDED.target_id, uploaded_by = EXCLUDED.uploaded_by`,
    [attachment.id, attachment.candidateId, attachment.fileName, attachment.mediaType, attachment.size, attachment.data, attachment.createdAt, attachment.category ?? "submission", attachment.targetId ?? null, attachment.uploadedBy ? JSON.stringify(attachment.uploadedBy) : null]);
  }

  async readAttachment(id: string): Promise<TaskAttachment | undefined> {
    const result = await this.database.query<AttachmentRow>("SELECT id, candidate_id, file_name, media_type, size, data, created_at, category, target_id, uploaded_by FROM release_testing_attachments WHERE id = $1", [id]);
    const row = result.rows[0];
    return row ? { id: row.id, candidateId: row.candidate_id, fileName: row.file_name, mediaType: row.media_type, size: Number(row.size), data: Buffer.from(row.data), createdAt: row.created_at, ...(row.category ? { category: row.category } : {}), ...(row.target_id ? { targetId: row.target_id } : {}), ...(row.uploaded_by ? { uploadedBy: row.uploaded_by } : {}) } : undefined;
  }

  async listTargets(): Promise<SoftwareTarget[]> {
    const result = await this.database.query<SettingsRow>("SELECT data FROM release_testing_settings WHERE key = 'targets'");
    return result.rows[0]?.data ?? structuredClone(DEFAULT_TARGETS);
  }

  async saveTargets(targets: SoftwareTarget[]): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('targets', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [JSON.stringify(targets)]);
  }

  async listCompatibilityMatrix(): Promise<CompatibilitySystem[]> {
    const result = await this.database.query<CompatibilitySettingsRow>("SELECT data FROM release_testing_settings WHERE key = 'compatibility-matrix'");
    const stored = result.rows[0]?.data;
    if (!Array.isArray(stored)) return structuredClone(DEFAULT_COMPATIBILITY_MATRIX);
    return stored.filter(system => system.category === "mobile" || system.category === "tablet" || system.category === "desktop" || system.category === "browser");
  }

  async saveCompatibilityMatrix(matrix: CompatibilitySystem[]): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('compatibility-matrix', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [JSON.stringify(matrix)]);
  }

  async listPersonnel(): Promise<TestPersonnel[]> {
    const result = await this.database.query<PersonnelSettingsRow>("SELECT data FROM release_testing_settings WHERE key = 'personnel'");
    return result.rows[0]?.data ?? [];
  }

  async savePersonnel(personnel: TestPersonnel[]): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('personnel', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [JSON.stringify(personnel)]);
  }

  async countAttachments(candidateIds: readonly string[]): Promise<Record<string, number>> {
    if (!candidateIds.length) return {};
    const result = await this.database.query<{ candidate_id: string; count: string }>(
      "SELECT candidate_id, count(*)::text AS count FROM release_testing_attachments WHERE candidate_id = ANY($1::text[]) GROUP BY candidate_id", [candidateIds]);
    return Object.fromEntries(result.rows.map(row => [row.candidate_id, Number(row.count)]));
  }

  async getTaskDefaults(): Promise<TaskDefaults> {
    const result = await this.database.query<{ data: Partial<TaskDefaults> }>("SELECT data FROM release_testing_settings WHERE key = 'task-defaults'");
    return { ...emptyTaskDefaults(), ...result.rows[0]?.data };
  }

  async getApplicationSettings(): Promise<ApplicationSettings> {
    const result = await this.database.query<{ data: ApplicationSettings }>("SELECT data FROM release_testing_settings WHERE key = 'galaxy-links'");
    return storedApplicationSettings(result.rows[0]?.data);
  }

  async saveApplicationSettings(links: ApplicationSettings): Promise<void> {
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('galaxy-links', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [JSON.stringify(links)]);
  }

  async saveTaskDefaultRelatedIds(business: ProjectBusiness, relatedIds: string[]): Promise<void> {
    // Merge one business atomically so simultaneous edits to other businesses survive.
    await this.database.query(`INSERT INTO release_testing_settings (key, data, updated_at)
      VALUES ('task-defaults', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE
      SET data = release_testing_settings.data || EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [JSON.stringify({ [business]: { relatedIds } })]);
  }
}
