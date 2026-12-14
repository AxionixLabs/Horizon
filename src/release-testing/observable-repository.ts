import { InvalidationFeed } from "../core/invalidation-feed.js";
import type { CompatibilitySystem, DeliveryProject, EvidenceRecord, ReleaseCandidate, ReleaseTestingRepository, SoftwareTarget, TaskAttachment, TestPersonnel } from "./types.js";
import type { TaskQueryScope } from "./task-catalog.js";
import type { ProjectBusiness } from "./project-business.js";
import type { ApplicationSettings } from "./application-settings.js";

/** Decorates persistence, so HTTP, capabilities and report signing share the same commit boundary. */
export class ObservableReleaseTestingRepository implements ReleaseTestingRepository {
  constructor(private readonly source: ReleaseTestingRepository, readonly changes = new InvalidationFeed(),
    private readonly changed: () => void = () => changes.invalidate()) {}

  async withCandidateLock<T>(id: string, run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    let dirty = false;
    const result = await this.source.withCandidateLock(id, repository => run(new ObservableReleaseTestingRepository(repository, this.changes, () => { dirty = true; })));
    if (dirty) this.changed();
    return result;
  }
  listProjects() { return this.source.listProjects(); }
  async withPersonnelLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    let dirty = false;
    const result = await this.source.withPersonnelLock(repository => run(new ObservableReleaseTestingRepository(repository, this.changes, () => { dirty = true; })));
    if (dirty) this.changed();
    return result;
  }
  async withProjectCatalogLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    let dirty = false;
    const result = await this.source.withProjectCatalogLock(repository => run(new ObservableReleaseTestingRepository(repository, this.changes, () => { dirty = true; })));
    if (dirty) this.changed();
    return result;
  }
  queryTasks(scope: TaskQueryScope) { return this.source.queryTasks(scope); }
  listTaskSignals() { return this.source.listTaskSignals(); }
  latestProjectTasks(projectIds: readonly string[]) { return this.source.latestProjectTasks(projectIds); }
  taskOrder(projectId?: string) { return this.source.taskOrder(projectId); }
  async withTaskOrderLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    let dirty = false;
    const result = await this.source.withTaskOrderLock(repository => run(new ObservableReleaseTestingRepository(repository, this.changes, () => { dirty = true; })));
    if (dirty) this.changed();
    return result;
  }
  listCandidates() { return this.source.listCandidates(); }
  personalActivity(query: Parameters<ReleaseTestingRepository["personalActivity"]>[0]) { return this.source.personalActivity(query); }
  pendingAssignments(limit: number) { return this.source.pendingAssignments(limit); }
  findCandidate(id: string) { return this.source.findCandidate(id); }
  listEvidence(candidateId?: string) { return this.source.listEvidence(candidateId); }
  async appendEvidence(value: EvidenceRecord) { await this.source.appendEvidence(value); this.changed(); }
  listAttachments(candidateId?: string) { return this.source.listAttachments(candidateId); }
  countAttachments(candidateIds: readonly string[]) { return this.source.countAttachments(candidateIds); }
  readAttachment(id: string) { return this.source.readAttachment(id); }
  listTargets() { return this.source.listTargets(); }
  listCompatibilityMatrix() { return this.source.listCompatibilityMatrix(); }
  listPersonnel() { return this.source.listPersonnel(); }
  getTaskDefaults() { return this.source.getTaskDefaults(); }
  getApplicationSettings() { return this.source.getApplicationSettings(); }
  async saveApplicationSettings(value: ApplicationSettings) { await this.source.saveApplicationSettings(value); this.changed(); }
  async saveTaskDefaultRelatedIds(business: ProjectBusiness, relatedIds: string[]) { await this.source.saveTaskDefaultRelatedIds(business, relatedIds); this.changed(); }
  async saveProject(value: DeliveryProject) { await this.source.saveProject(value); this.changed(); }
  async deleteProject(id: string) { await this.source.deleteProject(id); this.changed(); }
  async saveCandidate(value: ReleaseCandidate) { await this.source.saveCandidate(value); this.changed(); }
  async deleteCandidate(id: string) { await this.source.deleteCandidate(id); this.changed(); }
  async saveAttachment(value: TaskAttachment) { await this.source.saveAttachment(value); this.changed(); }
  async saveTargets(value: SoftwareTarget[]) { await this.source.saveTargets(value); this.changed(); }
  async saveCompatibilityMatrix(value: CompatibilitySystem[]) { await this.source.saveCompatibilityMatrix(value); this.changed(); }
  async savePersonnel(value: TestPersonnel[]) { await this.source.savePersonnel(value); this.changed(); }
}

const observed = new WeakMap<ReleaseTestingRepository, ObservableReleaseTestingRepository>();
export function observeReleaseRepository(repository: ReleaseTestingRepository): ObservableReleaseTestingRepository {
  if (repository instanceof ObservableReleaseTestingRepository) return repository;
  let wrapper = observed.get(repository);
  if (!wrapper) { wrapper = new ObservableReleaseTestingRepository(repository); observed.set(repository, wrapper); }
  return wrapper;
}
