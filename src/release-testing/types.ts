export type DeliveryProjectKind = "hardware" | "software";

export type TargetKind = "app" | "pc";
export type TargetPlatform = "android" | "ios" | "windows" | "macos" | "custom";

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
];

export const TEST_APPLICATIONS = [
  "Neewer Studio",
  "Neewer Home",
  "Neewer Flash",
  "Neewer Teleprompter",
  "NCC",
] as const;
export type TestApplication = typeof TEST_APPLICATIONS[number];

export type WorkflowStage =
  | "requirements-review"
  | "test-design"
  | "development"
  | "single-device"
  | "compatibility"
  | "tf"
  | "store-readiness"
  | "release-gate"
  | "launched";

export type WorkflowStatus = "not-started" | "on-track" | "blocked" | "awaiting-review" | "completed";
export type StageStatus = "pending" | "in-progress" | "passed" | "blocked" | "skipped";

export interface DeliveryProject {
  id: string;
  name: string;
  kind: DeliveryProjectKind;
  owner: string;
  apps: string[];
  targets: string[];
  devices: string[];
  status: "active" | "archived";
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

export interface ReleaseCandidate {
  id: string;
  projectId: string;
  title: string;
  version: string;
  kind: DeliveryProjectKind;
  owner: string;
  linkedApps: string[];
  linkedTargets: string[];
  linkedDevices: string[];
  currentStage: WorkflowStage;
  status: WorkflowStatus;
  stages: Record<WorkflowStage, StageCheckpoint>;
  blockers: string[];
  evidenceCount: number;
  coverage: { done: number; total: number };
  updatedAt: string;
  createdAt: string;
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
  listCandidates(): Promise<ReleaseCandidate[]>;
  findCandidate(id: string): Promise<ReleaseCandidate | undefined>;
  saveCandidate(candidate: ReleaseCandidate): Promise<void>;
  listEvidence(candidateId?: string): Promise<EvidenceRecord[]>;
  saveEvidence(evidence: EvidenceRecord): Promise<void>;
  listTargets(): Promise<SoftwareTarget[]>;
  saveTargets(targets: SoftwareTarget[]): Promise<void>;
}
