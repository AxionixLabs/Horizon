import type { TargetPlatformId, TARGET_KIND_LABELS } from "./catalog.js";
import type { ProjectBusiness } from "./project-business.js";
import type { TaskType } from "./task-types.js";
import type { ApplicationSettings, ApplicationRecentTask } from "./application-settings.js";
import type { TaskPage, TaskQueryScope, TaskSignal } from "./task-catalog.js";

export type TargetKind = keyof typeof TARGET_KIND_LABELS;
export type TargetPlatform = TargetPlatformId;

export interface SoftwareTarget {
  id: string;
  name: string;
  kind: TargetKind;
  platform: TargetPlatform;
  enabled: boolean;
}

export type CompatibilityCategory = "mobile" | "tablet" | "desktop" | "browser";

export interface CompatibilityVersion {
  id: string;
  label: string;
  enabled: boolean;
  sortOrder: number;
}

export interface CompatibilitySystem {
  id: string;
  label: string;
  category: CompatibilityCategory;
  /** Existing target platform IDs that can consume this system matrix. */
  targetPlatforms: string[];
  enabled: boolean;
  sortOrder: number;
  versions: CompatibilityVersion[];
}

/** Legacy task assignment categories. Directory sync does not assign a role. */
export type PersonnelRole = "tester" | "developer";

export interface TestPersonnel {
  id: string;
  name: string;
  /** Kept only for records created by the old manual assignment flow. */
  role?: PersonnelRole;
  userId: string;
  /** Directory metadata captured when the DingTalk identity is confirmed. */
  department?: string;
  /** Ordered DingTalk department names from the synchronized root to the leaf. */
  departmentPath?: string[];
  /** DingTalk leaf department ID when the record came from a directory sync. */
  departmentId?: string;
  position?: string;
  jobNumber?: string;
  enabled: boolean;
  /** Only confirmed absence within the synchronized root marks directory departure. */
  directoryRoot?: string;
  departedAt?: string;
  /** Archived identities remain resolvable by historical business records. */
  archivedAt?: string;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersonnelSyncResult {
  personnel: TestPersonnel[];
  rootDepartment: string;
  total: number;
  added: number;
  updated: number;
  disabled: number;
}

/** Projects and platforms are user settings; an empty installation stays empty until configured. */
export const DEFAULT_TARGETS: SoftwareTarget[] = [];

export type WorkflowProgress =
  | "to-submit"
  | "test-ready"
  | "test-running"
  | "pre-release-running"
  | "install-running"
  | "development-ready"
  | "development-running"
  | "self-testing"
  | "release-flow";

/** Per-platform release states; only App workflows require reports and signing. */
export type ReleaseFlowState = "report-preparation" | "pending-signature" | "pending-release" | "launched";

export const CORRECTABLE_PROGRESS_IDS = ["to-submit", "test-ready", "test-running", "pre-release-running", "install-running", "development-ready", "development-running", "self-testing"] as const;
export type CorrectableProgress = typeof CORRECTABLE_PROGRESS_IDS[number];

export function isCorrectableProgress(value: unknown): value is CorrectableProgress {
  return CORRECTABLE_PROGRESS_IDS.some(progress => progress === value);
}

export type WorkflowProgressStatus = "in-progress" | "blocked" | "paused" | "completed";

export function supportsProgressStatus(progress: WorkflowProgress): boolean {
  return progress === "test-running" || progress === "pre-release-running" || progress === "install-running" || progress === "development-running" || progress === "self-testing";
}

export interface WorkflowStage {
  id: WorkflowProgress;
  label: string;
  shortLabel: string;
  selectable: boolean;
}

export const WORKFLOW_STAGES: WorkflowStage[] = [
  { id: "to-submit", label: "待提测", shortLabel: "待提测", selectable: true },
  { id: "test-ready", label: "待测试", shortLabel: "待测试", selectable: true },
  { id: "test-running", label: "测试环境", shortLabel: "测试环境", selectable: true },
  { id: "pre-release-running", label: "预发环境", shortLabel: "预发环境", selectable: true },
  { id: "install-running", label: "内测", shortLabel: "内测", selectable: true },
  { id: "release-flow", label: "报告准备", shortLabel: "报告准备", selectable: false },
];

export const WORKFLOW_STAGE_CATALOG: WorkflowStage[] = [...WORKFLOW_STAGES,
  { id: "development-ready", label: "待开发", shortLabel: "待开发", selectable: true },
  { id: "development-running", label: "开发中", shortLabel: "开发中", selectable: true },
  { id: "self-testing", label: "自测", shortLabel: "自测", selectable: true },
];
export const WORKFLOW_PROGRESS_LABELS = Object.fromEntries(WORKFLOW_STAGE_CATALOG.map(stage => [stage.id, stage.label])) as Record<WorkflowProgress, string>;

export type StageStatus = "pending" | "in-progress" | "passed" | "blocked" | "skipped";

export type TestPriority = "P0" | "P1" | "P2" | "P3";

export { TASK_TYPES, type TaskType } from "./task-types.js";

export interface DeliveryProject {
  id: string;
  name: string;
  business: ProjectBusiness;
  planet?: import("./project-planet.js").ProjectPlanetConfiguration;
  owner: string;
  apps: string[];
  targets: string[];
  /** Project logo data resource. */
  logoDataUrl: string;
  /** Freeform project-wide scope, copied into each newly generated report. */
  regressionScope?: string;
  status: "active" | "archived";
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StageCheckpoint {
  status: StageStatus;
  owner?: string;
  note?: string;
  decidedAt?: string;
  evidenceCount: number;
}

export interface PlatformProgress {
  /** The signed report authorizing this platform's release. */
  releaseReportId?: string;
  currentProgress: WorkflowProgress;
  releaseState?: ReleaseFlowState;
  progressStatus: WorkflowProgressStatus;
  progressPercent?: number;
  checkpoints: Record<WorkflowProgress, StageCheckpoint>;
  blockers: string[];
  evidenceCount: number;
  updatedAt: string;
}

export interface StageCorrection {
  id: string;
  targetId: string;
  before: PlatformProgress;
  progress: CorrectableProgress;
  reason: string;
  actor: { id: string; displayName: string };
  createdAt: string;
  invalidatedReleaseTargetIds: string[];
}

export type RequirementSourceKind = "zentao" | "text" | "attachment" | "chat" | "oral" | "none";

export interface RequirementContent {
  source: RequirementSourceKind;
  summary?: string;
  sourceUrl?: string;
  updatedAt?: string;
}

export interface PlatformSubmission {
  version?: string;
  build?: string;
  downloadUrl?: string;
  summary?: string;
  testFocus?: string;
  compatibilityVersionIds?: string[];
  updatedAt?: string;
}

export interface PlatformTesting {
  content?: string;
  compatibilityVersionIds?: string[];
  scope?: string;
  environment?: string;
  result?: string;
  issues?: string;
  updatedAt?: string;
}

/** Optional verification notes for productivity tasks, scoped to one platform. */
export interface PlatformSelfTesting {
  content?: string;
  updatedAt?: string;
}

export interface TaskAssignees { ownerId: string; supportIds: string[]; relatedIds: string[]; }
export type TaskDefaults = Record<ProjectBusiness, { relatedIds: string[] }>;

export interface ReleaseCandidate {
  assignmentNotice?: import("./assignment-model.js").AssignmentNotice;
  id: string;
  projectId: string;
  title: string;
  owner: string;
  testSupports: string[];
  developers: string[];
  assignees?: TaskAssignees;
  priority: TestPriority;
  taskType: TaskType;
  plannedSubmitDate?: string;
  /** Task-wide dates shared by every platform. */
  plannedCompletionDate?: string;
  actualCompletionDate?: string;
  requirement?: RequirementContent;
  submissions?: Record<string, PlatformSubmission>;
  testing?: Record<string, PlatformTesting>;
  selfTesting?: Record<string, PlatformSelfTesting>;
  submissionAttachmentId?: string;
  attachmentRevision?: string;
  /** Shared attachments use '*'; platform attachments only invalidate their own scope. */
  attachmentRevisions?: Record<string, string>;
  linkedApps: string[];
  linkedTargets: string[];
  sortOrder?: number;
  archivedAt?: string;
  currentProgress: WorkflowProgress;
  /** Only used while currentProgress is release-flow. */
  releaseState?: ReleaseFlowState;
  progressStatus: WorkflowProgressStatus;
  progressPercent?: number;
  checkpoints: Record<WorkflowProgress, StageCheckpoint>;
  blockers: string[];
  evidenceCount: number;
  /** Number of uploaded attachment files; kept separate from execution evidence. */
  attachmentCount?: number;
  coverage: { done: number; total: number };
  targetProgress?: Record<string, PlatformProgress>;
  /** Append-only corrections also invalidate report snapshots, even after returning to the same stage. */
  stageCorrections?: StageCorrection[];
  updatedAt: string;
  createdAt: string;
}

export type TaskAttachmentCategory = "requirement" | "submission" | "testing";

export interface TaskAttachmentSummary {
  id: string;
  candidateId: string;
  fileName: string;
  mediaType: string;
  size: number;
  createdAt: string;
  category?: TaskAttachmentCategory;
  targetId?: string;
  uploadedBy?: { id?: string; name: string };
}

export interface TaskAttachment extends TaskAttachmentSummary {
  data: Buffer;
}

export interface EvidenceRecord {
  id: string;
  candidateId: string;
  kind: "log" | "screenshot" | "video" | "test-run" | "defect" | "document" | "task-change";
  targetId?: string;
  activity?: import("./task-activity.js").TaskActivity;
  title: string;
  source?: string;
  stage: WorkflowProgress;
  createdAt: string;
}

export interface WorkflowBoard {
  stages: WorkflowStage[];
  projects: DeliveryProject[];
  candidates: ReleaseCandidate[];
  evidence: EvidenceRecord[];
  attachments: TaskAttachmentSummary[];
  targets: SoftwareTarget[];
  compatibilityMatrix?: CompatibilitySystem[];
  personnel?: TestPersonnel[];
  taskDefaults?: TaskDefaults;
  applicationSettings?: ApplicationSettings;
  applicationTasks?: ApplicationRecentTask[];
  metrics: {
    activeCandidates: number;
    blockedCandidates: number;
    awaitingReview: number;
    readyToLaunch: number;
  };
}

export interface ReleaseTestingRepository {
  personalActivity(query: { actorId: string; personnelId: string; personnelUserId: string; from: string; until: string; limit: number }): Promise<Array<{ evidence: EvidenceRecord; taskId: string; taskTitle: string; projectId: string; projectName: string; assignees?: TaskAssignees }>>;
  withPersonnelLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T>;
  withProjectCatalogLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T>;
  queryTasks(scope: TaskQueryScope): Promise<TaskPage>;
  listTaskSignals(): Promise<TaskSignal[]>;
  latestProjectTasks(projectIds: readonly string[]): Promise<ApplicationRecentTask[]>;
  withTaskOrderLock<T>(run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T>;
  taskOrder(projectId?: string): Promise<Array<Pick<ReleaseCandidate, "id" | "projectId" | "sortOrder" | "createdAt" | "updatedAt">>>;
  withCandidateLock<T>(id: string, run: (repository: ReleaseTestingRepository) => Promise<T>): Promise<T>;
  deleteCandidate(id: string): Promise<void>;
  listProjects(): Promise<DeliveryProject[]>;
  saveProject(project: DeliveryProject): Promise<void>;
  deleteProject(id: string): Promise<void>;
  listCandidates(): Promise<ReleaseCandidate[]>;
  pendingAssignments(limit: number): Promise<ReleaseCandidate[]>;
  findCandidate(id: string): Promise<ReleaseCandidate | undefined>;
  saveCandidate(candidate: ReleaseCandidate): Promise<void>;
  listEvidence(candidateId?: string): Promise<EvidenceRecord[]>;
  appendEvidence(evidence: EvidenceRecord): Promise<void>;
  listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]>;
  countAttachments(candidateIds: readonly string[]): Promise<Record<string, number>>;
  saveAttachment(attachment: TaskAttachment): Promise<void>;
  readAttachment(id: string): Promise<TaskAttachment | undefined>;
  listTargets(): Promise<SoftwareTarget[]>;
  saveTargets(targets: SoftwareTarget[]): Promise<void>;
  listCompatibilityMatrix(): Promise<CompatibilitySystem[]>;
  saveCompatibilityMatrix(matrix: CompatibilitySystem[]): Promise<void>;
  listPersonnel(): Promise<TestPersonnel[]>;
  savePersonnel(personnel: TestPersonnel[]): Promise<void>;
  getTaskDefaults(): Promise<TaskDefaults>;
  getApplicationSettings(): Promise<ApplicationSettings>;
  saveApplicationSettings(links: ApplicationSettings): Promise<void>;
  saveTaskDefaultRelatedIds(business: ProjectBusiness, relatedIds: string[]): Promise<void>;
}
