import type { TargetPlatformId } from "./catalog.js";

export type TargetKind = "app" | "pc";
export type TargetPlatform = TargetPlatformId;

export interface SoftwareTarget {
  id: string;
  name: string;
  kind: TargetKind;
  platform: TargetPlatform;
  enabled: boolean;
}

export type PersonnelRole = "tester" | "developer";

export interface TestPersonnel {
  id: string;
  name: string;
  role: PersonnelRole;
  userId: string;
  enabled: boolean;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

/** Projects and platforms are user settings; an empty installation stays empty until configured. */
export const DEFAULT_TARGETS: SoftwareTarget[] = [];

export type WorkflowProgress =
  | "to-submit"
  | "test-ready"
  | "test-running"
  | "pre-release-running"
  | "install-running"
  | "release-ready"
  | "launched";

export type WorkflowProgressStatus = "in-progress" | "blocked" | "completed";

export const WORKFLOW_STAGES: Array<{ id: WorkflowProgress; label: string; shortLabel: string }> = [
  { id: "to-submit", label: "待提测", shortLabel: "待提测" },
  { id: "test-ready", label: "待测试", shortLabel: "待测试" },
  { id: "test-running", label: "测试中（测试环境）", shortLabel: "测试环境" },
  { id: "pre-release-running", label: "测试中（预发环境）", shortLabel: "预发测试" },
  { id: "install-running", label: "测试中（内测）", shortLabel: "内测" },
  { id: "release-ready", label: "测试完成可上线", shortLabel: "可上线" },
  { id: "launched", label: "已上线", shortLabel: "已上线" },
];

export const WORKFLOW_PROGRESS_LABELS = Object.fromEntries(WORKFLOW_STAGES.map(stage => [stage.id, stage.label])) as Record<WorkflowProgress, string>;

export type StageStatus = "pending" | "in-progress" | "passed" | "blocked" | "skipped";

export type TestPriority = "P0" | "P1" | "P2" | "P3";

export const TASK_TYPES = [
  "需求测试",
  "系统兼容",
  "插件集成",
  "版本回归",
  "缺陷验证",
  "线上问题",
  "自动化测试",
  "AI 测试建设",
  "测试工具建设",
  "测试环境建设",
  "测试资源管理",
  "测试规范建设",
  "测试资产建设",
  "技术预研",
  "其他",
] as const;
export type TaskType = typeof TASK_TYPES[number];

export interface DeliveryProject {
  id: string;
  name: string;
  owner: string;
  apps: string[];
  targets: string[];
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
  currentProgress: WorkflowProgress;
  progressStatus: WorkflowProgressStatus;
  checkpoints: Record<WorkflowProgress, StageCheckpoint>;
  blockers: string[];
  evidenceCount: number;
  updatedAt: string;
}

export interface ReleaseCandidate {
  id: string;
  projectId: string;
  title: string;
  owner: string;
  testSupports: string[];
  developers: string[];
  priority: TestPriority;
  taskType: TaskType;
  plannedSubmitDate?: string;
  plannedCompletionDate?: string;
  actualCompletionDate?: string;
  submissionAttachmentId?: string;
  linkedApps: string[];
  linkedTargets: string[];
  sortOrder?: number;
  currentProgress: WorkflowProgress;
  progressStatus: WorkflowProgressStatus;
  checkpoints: Record<WorkflowProgress, StageCheckpoint>;
  blockers: string[];
  evidenceCount: number;
  coverage: { done: number; total: number };
  targetProgress?: Record<string, PlatformProgress>;
  updatedAt: string;
  createdAt: string;
}

export interface TaskAttachmentSummary {
  id: string;
  candidateId: string;
  fileName: string;
  mediaType: string;
  size: number;
  createdAt: string;
}

export interface TaskAttachment extends TaskAttachmentSummary {
  data: Buffer;
}

export interface EvidenceRecord {
  id: string;
  candidateId: string;
  kind: "log" | "screenshot" | "video" | "test-run" | "defect" | "document";
  title: string;
  source?: string;
  stage: WorkflowProgress;
  createdAt: string;
}

export interface WorkflowBoard {
  stages: Array<{ id: WorkflowProgress; label: string; shortLabel: string }>;
  projects: DeliveryProject[];
  candidates: ReleaseCandidate[];
  evidence: EvidenceRecord[];
  attachments: TaskAttachmentSummary[];
  targets: SoftwareTarget[];
  personnel?: TestPersonnel[];
  metrics: {
    activeCandidates: number;
    blockedCandidates: number;
    awaitingReview: number;
    readyToLaunch: number;
  };
}

export interface ReleaseTestingRepository {
  listProjects(): Promise<DeliveryProject[]>;
  saveProject(project: DeliveryProject): Promise<void>;
  deleteProject(id: string): Promise<void>;
  listCandidates(): Promise<ReleaseCandidate[]>;
  findCandidate(id: string): Promise<ReleaseCandidate | undefined>;
  saveCandidate(candidate: ReleaseCandidate): Promise<void>;
  listEvidence(candidateId?: string): Promise<EvidenceRecord[]>;
  listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]>;
  saveAttachment(attachment: TaskAttachment): Promise<void>;
  readAttachment(id: string): Promise<TaskAttachment | undefined>;
  listTargets(): Promise<SoftwareTarget[]>;
  saveTargets(targets: SoftwareTarget[]): Promise<void>;
  listPersonnel(): Promise<TestPersonnel[]>;
  savePersonnel(personnel: TestPersonnel[]): Promise<void>;
}
