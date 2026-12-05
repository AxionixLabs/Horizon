import type { ZentaoBug } from "../reporting/zentao.js";
import type { TargetPlatformId } from "../release-testing/catalog.js";
import type { ApiPrincipal } from "../core/http-routes.js";
import type { ReleaseTestingRepository } from "../release-testing/types.js";

export type TestReportStatus = "ready" | "blocked";
export type TestReportApprovalState = "draft" | "pending-signature" | "signed" | "returned";

export interface ReportScopeInput { candidateId: string; targetIds: string[] }
/** Report scope selected by requirements and platforms; client versions come from frozen task data. */
export interface ReportReleaseSelection { candidateIds: string[]; platforms: TargetPlatformId[] }
export interface ReportRequirementSelection {
  candidateId: string;
  title: string;
  targets: Array<{ id: string; platform: TargetPlatformId; ready: boolean; phase?: string; version?: string }>;
}
export interface ReportTaskScope extends ReportScopeInput { taskSnapshotFingerprint: string }
export interface ReportApplication {
  id: string;
  userId: string;
  displayName: string;
  requestedAt: string;
  revision: number;
  fingerprint: string;
  targetIds: string[];
  scopes?: ReportScopeInput[];
}

export interface ReportWorkflowEvent {
  action: "submitted" | "withdrawn" | "returned" | "signed";
  userId: string;
  displayName: string;
  at: string;
  revision: number;
  applicationId: string;
  reason?: string;
}

export interface ReportActions {
  edit: boolean;
  submit: boolean;
  withdraw: boolean;
  revise: boolean;
  sign: boolean;
  return: boolean;
}

export interface ReportReturnReview {
  reason: string;
  userId: string;
  displayName: string;
  returnedAt: string;
  revision: number;
}

export interface ReportVersionEntry {
  id: string;
  version?: number;
  generatedAt: string;
  generatedBy?: string;
  platforms: TargetPlatformId[];
  approvalState?: TestReportApprovalState;
  returnReview?: ReportReturnReview;
  signers: string[];
  isCurrent: boolean;
  signingBlockedReason?: string;
  invalidReason?: string;
  application?: ReportApplication;
  workflowHistory?: ReportWorkflowEvent[];
  revisedFromId?: string;
  latestReportId?: string;
  supersedesReportIds?: string[];
  deletedAt?: string;
  corrections?: Array<Omit<ReportContentChange, "previousModel">>;
}

export interface ReportTaskWorkspace {
  candidateId: string;
  title: string;
  owner?: string;
  projectName: string;
  projectLogoDataUrl?: string;
  canGenerate: boolean;
  generationBlockedReason?: string;
  targets: Array<{ id: string; platform: TargetPlatformId; ready: boolean; phase?: string; version?: string }>;
  relatedTasks?: Array<{
    candidateId: string; title: string; owner: string;
    targets: Array<{ id: string; platform: TargetPlatformId; ready: boolean; phase: string; version?: string }>;
    reports: Array<{ id: string; targetIds: string[]; corrections: number }>;
  }>;
  reports: Array<Pick<ReportVersionEntry, "id" | "version" | "generatedAt" | "platforms" | "approvalState" | "isCurrent" | "deletedAt" | "signingBlockedReason" | "invalidReason" | "latestReportId" | "supersedesReportIds"> & {
    targetIds: string[];
    scopes?: ReportScopeInput[];
    release?: ReportReleaseSelection;
    blockedReason?: string;
    corrections?: number;
  }>;
}

export interface ReportContentFields {
  reportTitle: string;
  conclusion: string;
  risks: string[];
  versionContents: Array<{ title: string }>;
  regressionScopeText: string;
  bugIds: number[];
}

export interface ReportContentInput extends ReportContentFields {
  expectedRevision: number;
}

export interface ReportContentChange {
  revision: number;
  editedAt: string;
  userId: string;
  displayName: string;
  fields: string[];
  removedBugIds: number[];
  restoredBugIds: number[];
  previousFingerprint: string;
  previousModel: TestReportModel;
}
export type TestReportConclusion = "pending" | "allowed-with-changes" | "blocked";

export interface TestReportSignature {
  userId: string;
  displayName: string;
  role: "admin" | "super_admin";
  signedAt: string;
  reviewRevision?: number;
  /** Cryptographic proof added by the report signing key ring. */
  algorithm?: "Ed25519";
  keyId?: string;
  signature?: string;
  payload?: string;
}

export type TestReportSignatureStatus = "valid" | "invalid" | "unsigned" | "key-unavailable";

export interface ReportVersionContent {
  title: string;
  source: "requirements" | "manual";
}

export interface ReportRequirementAttachment {
  candidateId?: string;
  taskTitle?: string;
  id: string;
  fileName: string;
  size: number;
}

export interface RegressionScopeRule {
  module: string;
  points: string;
}

export interface CompatibilityRule {
  platform: TargetPlatformId;
  deviceType: string;
  model: string;
  systemVersion: string;
  enabled: boolean;
}

export interface ReportRuleSet {
  id: string;
  projectName: string;
  zentaoProductId: number;
  templateId: string;
  version: number;
  enabled: boolean;
  title: string;
  testType: string;
  clientVersions: string[];
  sourceDocumentName?: string;
  versionContentSource: "requirements-document" | "manual";
  versionContents: ReportVersionContent[];
  regressionScopeSource: "submission-document" | "settings" | "manual";
  regressionScope: RegressionScopeRule[];
  riskWarnings: string[];
  compatibilityTargets: CompatibilityRule[];
  unresolvedBugStatuses: Array<ZentaoBug["status"]>;
  defaultConclusion: TestReportConclusion;
  defaultReviewText: string;
  sourceDocumentCounts?: { unresolvedBugs?: number; defectTotal?: number };
  createdAt: string;
  updatedAt: string;
}

export interface ReportBug {
  id: number;
  title: string;
  priority: number;
  severity: number;
  status: ZentaoBug["status"];
  owner: string;
  url: string;
  openedAt: string;
}

export interface ReportPlatformResult {
  candidateId?: string;
  taskTitle?: string;
  targetId: string;
  platform: TargetPlatformId;
  name: string;
  progress: string;
  status: string;
}

export interface TestReportModel {
  /** Immutable release scope; report revision numbers remain independent. */
  release?: ReportReleaseSelection;
  /** Frozen provenance, retained when the editable version summary is corrected. */
  requirements?: Array<{
    candidateId: string; title: string; owner: string; testType: string; summary: string; sourceUrl?: string;
    platforms: Array<{ targetId: string; platform: TargetPlatformId; version?: string; progress: string; status: string }>;
  }>;
  document: {
    projectName: string;
    taskTitle: string;
    reportTitle: string;
    testType: string;
    clientVersions: string[];
    owner: string;
    testSupports: string[];
    developers: string[];
    generatedAt: string;
    templateId: string;
    ruleSetId: string;
    ruleSetVersion: number;
  };
  conclusion: {
    status: TestReportConclusion;
    unresolvedBugCount: number;
    reviewText: string;
    gateReasons: string[];
  };
  risks: string[];
  versionContents: ReportVersionContent[];
  requirementAttachments?: ReportRequirementAttachment[];
  /** Freeform scope frozen from project settings. */
  regressionScopeText: string;
  compatibilitySystems: ReportCompatibilitySystem[];
  bugs: ReportBug[];
  platformResults: ReportPlatformResult[];
  dataQualityWarnings: string[];
}

export interface TestReport {
  id: string;
  version?: number;
  generatedBy?: string;
  application?: ReportApplication;
  workflowHistory?: ReportWorkflowEvent[];
  revisedFromId?: string;
  /** Request-scoped permissions and availability, never part of the content fingerprint. */
  actions?: ReportActions;
  invalidReason?: string;
  supersedesReportIds?: string[];
  returnReview?: ReportReturnReview;
  candidateId: string;
  /** The entry task identifies the coordinator; all report membership uses scopes. */
  scopes?: ReportTaskScope[];
  contentHistory?: ReportContentChange[];
  projectId: string;
  projectName: string;
  ruleSetId: string;
  templateId: string;
  generatedAt: string;
  sourceFingerprint: string;
  /** Explicit frozen platform scope. */
  targetIds: string[];
  taskSnapshotFingerprint: string;
  /** Read-time eligibility; never part of the frozen report content. */
  signingBlockedReason?: string;
  /** Read-time link to the replacement snapshot; never silently switch documents. */
  latestReportId?: string;
  reviewRevision?: number;
  signedTaskSnapshotFingerprint?: string;
  signedTargetIds?: string[];
  status: TestReportStatus;
  approvalState?: TestReportApprovalState;
  signatures?: TestReportSignature[];
  /** Request-scoped verification result; never included in the content fingerprint. */
  signatureStatus?: TestReportSignatureStatus;
  signedAt?: string;
  fingerprint: string;
  model: TestReportModel;
}

export interface ReportCompatibilitySystem {
  candidateId?: string;
  taskTitle?: string;
  targetId: string;
  platform: TargetPlatformId;
  systemId: string;
  versionId: string;
  system: string;
  version: string;
}

/** Retain only ordering and deletion audit, never the deleted snapshot content. */
export interface DeletedTestReport {
  scopes?: ReportScopeInput[];
  version?: number;
  targetIds: string[];
  id: string;
  candidateId: string;
  projectId: string;
  generatedAt: string;
  deletedAt: string;
  deletedBy: string;
}

export interface TestReportListQuery {
  query: string;
  projectId: string;
  approval: "all" | TestReportApprovalState;
  versions: "latest" | "all";
  page: number;
  pageSize: number;
}

export interface TestReportSummary {
  requirementCount?: number;
  id: string;
  candidateId: string;
  projectId: string;
  projectName: string;
  reportTitle: string;
  taskTitle: string;
  owner: string;
  platforms: TargetPlatformId[];
  generatedAt: string;
  approvalState: TestReportApprovalState;
  signingBlockedReason?: string;
  invalidReason?: string;
  latestReportId?: string;
  supersedesReportIds?: string[];
  signedAt?: string;
  signers: string[];
  isLatest: boolean;
  deletionVersion: string;
}

export interface TestReportList {
  items: TestReportSummary[];
  total: number;
  page: number;
  pageSize: number;
  projects: Array<{ id: string; name: string }>;
}

/** Current report receipts shared by the workspace inbox and task cards. */
export interface ReportInboxEntry {
  candidateIds?: string[];
  id: string;
  candidateId: string;
  projectId: string;
  projectName: string;
  taskTitle: string;
  platforms: TargetPlatformId[];
  version?: number;
  state: TestReportApprovalState | "invalid";
  approvalState?: TestReportApprovalState;
  invalidReason?: string;
  generatedAt: string;
  requestedAt?: string;
  requestedBy?: string;
  signedAt?: string;
  canSign: boolean;
}

export interface ReportInbox { items: ReportInboxEntry[] }

export interface TestReportRepository {
  withTaskLocks<T>(candidateIds: string[], tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T>;
  withTaskLock<T>(candidateId: string, tasks: ReleaseTestingRepository, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T>;
  listRuleSets(): Promise<ReportRuleSet[]>;
  findRuleSet(id: string): Promise<ReportRuleSet | undefined>;
  saveRuleSet(ruleSet: ReportRuleSet): Promise<void>;
  listReports(query: TestReportListQuery): Promise<TestReportList>;
  findReport(id: string): Promise<TestReport | undefined>;
  findLatestReport(candidateId: string, targetId?: string): Promise<TestReport | undefined>;
  latestReportTime(candidateId: string): Promise<string | undefined>;
  listTaskReportRecords(candidateId: string): Promise<Array<TestReport | DeletedTestReport>>;
  deleteReport(record: DeletedTestReport): Promise<void>;
  findReportBySource(candidateId: string, ruleSetId: string, sourceFingerprint: string): Promise<TestReport | undefined>;
  saveReport(report: TestReport): Promise<void>;
}

export type ReportSigner = Pick<ApiPrincipal, "id" | "username" | "displayName" | "roles">;
