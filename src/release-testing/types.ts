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

export type WorkflowStage =
  | "test-environment"
  | "pre-release"
  | "install-verification"
  | "release-review";

export type WorkflowState =
  | "to-submit"
  | "ready-to-test"
  | "testing"
  | "test-paused"
  | "test-completed"
  | "test-fix-verification"
  | "ready-for-pre-release"
  | "pre-release-ready-to-test"
  | "pre-release-testing"
  | "pre-release-paused"
  | "pre-release-completed"
  | "pre-release-fix-verification"
  | "ready-for-install-verification"
  | "overwrite-verification"
  | "review"
  | "launched";

export const WORKFLOW_STAGES: Array<{ id: WorkflowStage; label: string; shortLabel: string }> = [
  { id: "test-environment", label: "测试环境", shortLabel: "测试" },
  { id: "pre-release", label: "预发布环境", shortLabel: "预发布" },
  { id: "install-verification", label: "上架前覆盖安装验证", shortLabel: "覆盖安装" },
  { id: "release-review", label: "复核与上线", shortLabel: "上线" },
];

export const WORKFLOW_STATE_LABELS: Record<WorkflowState, string> = {
  "to-submit": "待提测",
  "ready-to-test": "待测试",
  testing: "测试中",
  "test-paused": "已暂停",
  "test-completed": "测试完成",
  "test-fix-verification": "测试完成，待修复后验证",
  "ready-for-pre-release": "可上预发布",
  "pre-release-ready-to-test": "待测试",
  "pre-release-testing": "测试中",
  "pre-release-paused": "已暂停",
  "pre-release-completed": "测试完成",
  "pre-release-fix-verification": "测试完成，待修复后验证",
  "ready-for-install-verification": "可上架前验证",
  "overwrite-verification": "覆盖安装验证",
  review: "复核",
  launched: "上线",
};

export const WORKFLOW_STATE_STAGE: Record<WorkflowState, WorkflowStage> = {
  "to-submit": "test-environment",
  "ready-to-test": "test-environment",
  testing: "test-environment",
  "test-paused": "test-environment",
  "test-completed": "test-environment",
  "test-fix-verification": "test-environment",
  "ready-for-pre-release": "test-environment",
  "pre-release-ready-to-test": "pre-release",
  "pre-release-testing": "pre-release",
  "pre-release-paused": "pre-release",
  "pre-release-completed": "pre-release",
  "pre-release-fix-verification": "pre-release",
  "ready-for-install-verification": "pre-release",
  "overwrite-verification": "install-verification",
  review: "release-review",
  launched: "release-review",
};

export type WorkflowStatus = "not-started" | "on-track" | "blocked" | "awaiting-review" | "completed";
export type StageStatus = "pending" | "in-progress" | "passed" | "blocked" | "skipped";
export type TestPriority = "P0" | "P1" | "P2" | "P3";

export interface DeliveryProject {
  id: string;
  name: string;
  owner: string;
  apps: string[];
  targets: string[];
  devices: string[];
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
  currentStage: WorkflowStage;
  currentState: WorkflowState;
  resumeState?: WorkflowState;
  status: WorkflowStatus;
  stages: Record<WorkflowStage, StageCheckpoint>;
  blockers: string[];
  evidenceCount: number;
  updatedAt: string;
}

export interface ReleaseCandidate {
  id: string;
  projectId: string;
  title: string;
  version: string;
  owner: string;
  testSupports: string[];
  developers: string[];
  priority: TestPriority;
  plannedSubmitDate?: string;
  plannedCompletionDate?: string;
  actualCompletionDate?: string;
  submissionAttachmentId?: string;
  linkedApps: string[];
  linkedTargets: string[];
  linkedDevices: string[];
  sortOrder?: number;
  currentStage: WorkflowStage;
  currentState: WorkflowState;
  resumeState?: WorkflowState;
  status: WorkflowStatus;
  stages: Record<WorkflowStage, StageCheckpoint>;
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
  stage: WorkflowStage;
  createdAt: string;
}

export interface WorkflowBoard {
  stages: Array<{ id: WorkflowStage; label: string; shortLabel: string }>;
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
