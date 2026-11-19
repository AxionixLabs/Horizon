import type { TargetPlatformId } from "./catalog.js";

export { TEST_PROJECT_GROUPS } from "./catalog.js";
export type { TestProjectGroup } from "./catalog.js";

export type TargetKind = "app" | "pc";
export type TargetPlatform = TargetPlatformId;

export interface SoftwareTarget {
  id: string;
  name: string;
  kind: TargetKind;
  platform: TargetPlatform;
  enabled: boolean;
}

export const DEFAULT_TARGETS: SoftwareTarget[] = [
  { id: "app-neewer-studio-android", name: "Neewer Studio", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-studio-ios", name: "Neewer Studio", kind: "app", platform: "ios", enabled: true },
  { id: "app-neewer-home-android", name: "Neewer Home", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-home-ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true },
  { id: "app-neewer-flash-android", name: "Neewer Flash", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-flash-ios", name: "Neewer Flash", kind: "app", platform: "ios", enabled: true },
  { id: "app-neewer-teleprompter-android", name: "Neewer Teleprompter", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-teleprompter-ios", name: "Neewer Teleprompter", kind: "app", platform: "ios", enabled: true },
  { id: "app-ncc-android", name: "NCC", kind: "app", platform: "android", enabled: true },
  { id: "app-ncc-ios", name: "NCC", kind: "app", platform: "ios", enabled: true },
  { id: "pc-ncc-windows", name: "NCC", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-ncc-macos", name: "NCC", kind: "pc", platform: "macos", enabled: true },
  { id: "app-neewer-home-harmonyos", name: "Neewer Home", kind: "app", platform: "harmonyos", enabled: true },
  { id: "app-neewer-studio-harmonyos", name: "Neewer Studio", kind: "app", platform: "harmonyos", enabled: true },
  { id: "app-neewer-flash-harmonyos", name: "Neewer Flash", kind: "app", platform: "harmonyos", enabled: true },
  { id: "app-neewer-mic-harmonyos", name: "Neewer Mic", kind: "app", platform: "harmonyos", enabled: true },
  { id: "app-neewer-teleprompter-harmonyos", name: "Neewer Teleprompter", kind: "app", platform: "harmonyos", enabled: true },
  { id: "app-ncc-harmonyos", name: "NCC", kind: "app", platform: "harmonyos", enabled: true },
  { id: "app-neewer-studio-tablet-harmonyos", name: "Neewer Studio Tablet", kind: "app", platform: "harmonyos", enabled: true },
  { id: "pc-neewer-home-windows", name: "Neewer Home", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-neewer-home-macos", name: "Neewer Home", kind: "pc", platform: "macos", enabled: true },
  { id: "pc-neewer-studio-windows", name: "Neewer Studio", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-neewer-studio-macos", name: "Neewer Studio", kind: "pc", platform: "macos", enabled: true },
  { id: "pc-neewer-flash-windows", name: "Neewer Flash", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-neewer-flash-macos", name: "Neewer Flash", kind: "pc", platform: "macos", enabled: true },
  { id: "app-neewer-mic-android", name: "Neewer Mic", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-mic-ios", name: "Neewer Mic", kind: "app", platform: "ios", enabled: true },
  { id: "pc-neewer-mic-windows", name: "Neewer Mic", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-neewer-mic-macos", name: "Neewer Mic", kind: "pc", platform: "macos", enabled: true },
  { id: "pc-neewer-teleprompter-windows", name: "Neewer Teleprompter", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-neewer-teleprompter-macos", name: "Neewer Teleprompter", kind: "pc", platform: "macos", enabled: true },
  { id: "app-neewer-studio-tablet-android", name: "Neewer Studio Tablet", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-studio-tablet-ios", name: "Neewer Studio Tablet", kind: "app", platform: "ios", enabled: true },
  { id: "pc-neewer-studio-tablet-windows", name: "Neewer Studio Tablet", kind: "pc", platform: "windows", enabled: true },
  { id: "pc-neewer-studio-tablet-macos", name: "Neewer Studio Tablet", kind: "pc", platform: "macos", enabled: true },
  { id: "app-neewer-studio-android-tablet", name: "Neewer Studio", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-neewer-studio-ipados", name: "Neewer Studio", kind: "app", platform: "ipados", enabled: true },
  { id: "app-neewer-home-android-tablet", name: "Neewer Home", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-neewer-home-ipados", name: "Neewer Home", kind: "app", platform: "ipados", enabled: true },
  { id: "app-neewer-flash-android-tablet", name: "Neewer Flash", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-neewer-flash-ipados", name: "Neewer Flash", kind: "app", platform: "ipados", enabled: true },
  { id: "app-neewer-teleprompter-android-tablet", name: "Neewer Teleprompter", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-neewer-teleprompter-ipados", name: "Neewer Teleprompter", kind: "app", platform: "ipados", enabled: true },
  { id: "app-neewer-mic-android-tablet", name: "Neewer Mic", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-neewer-mic-ipados", name: "Neewer Mic", kind: "app", platform: "ipados", enabled: true },
  { id: "app-neewer-studio-tablet-android-tablet", name: "Neewer Studio Tablet", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-neewer-studio-tablet-ipados", name: "Neewer Studio Tablet", kind: "app", platform: "ipados", enabled: true },
  { id: "app-ncc-android-tablet", name: "NCC", kind: "app", platform: "android-tablet", enabled: true },
  { id: "app-ncc-ipados", name: "NCC", kind: "app", platform: "ipados", enabled: true },
];

export const TEST_APPLICATIONS = [
  "Neewer Studio",
  "Neewer Home",
  "Neewer Flash",
  "Neewer Teleprompter",
  "NCC",
  "Neewer Mic",
  "Neewer Studio Tablet",
] as const;
export type TestApplication = typeof TEST_APPLICATIONS[number];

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
  saveEvidence(evidence: EvidenceRecord): Promise<void>;
  listAttachments(candidateId?: string): Promise<TaskAttachmentSummary[]>;
  saveAttachment(attachment: TaskAttachment): Promise<void>;
  readAttachment(id: string): Promise<TaskAttachment | undefined>;
  listTargets(): Promise<SoftwareTarget[]>;
  saveTargets(targets: SoftwareTarget[]): Promise<void>;
}
