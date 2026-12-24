import type { IrisTicketTemplate } from "../ai-settings/iris-config.js";
import type { AiDiagnostics } from "../ai/errors.js";

export const ZENTAO_BUG_TYPES = ["codeerror", "config", "install", "security", "performance", "standard",
  "automation", "designdefect", "others"] as const;

export const ZENTAO_ATTACHMENT_CATEGORIES = ["log", "screen_recording", "screenshot", "other"] as const;
export const ZENTAO_ATTACHMENT_ROLES = ["source_log", "defect_recording", "defect_screenshot", "expected_screenshot",
  "reference_image", "other"] as const;
export const ZENTAO_OS = {
  android: "android", ios: "ios", windows: "windows", macos: "osx", linux: "linux", other: "others",
} as const;
export type SubmissionOs = keyof typeof ZENTAO_OS;

export const ZENTAO_SUBMISSION_SOURCES = ["manual_review", "ai_one_click"] as const;

export type ZentaoBugType = typeof ZENTAO_BUG_TYPES[number];
export type ZentaoAttachmentCategory = typeof ZENTAO_ATTACHMENT_CATEGORIES[number];
export type ZentaoAttachmentRole = typeof ZENTAO_ATTACHMENT_ROLES[number];
export type ZentaoSubmissionSource = typeof ZENTAO_SUBMISSION_SOURCES[number];

export interface AiOneClickPromptInput {
  content: string;
  openedBuild: ["trunk"];
  sha256: string;
}

export interface AiOneClickPrompt extends AiOneClickPromptInput {
  targetApplication: string;
}

export interface ZentaoBugCreateInput {
  productID: number;
  title: string;
  openedBuild: string[];
  os?: typeof ZENTAO_OS[SubmissionOs];
  project?: number;
  execution?: number;
  severity: number;
  pri: number;
  type?: ZentaoBugType;
  steps?: string;
  story?: number;
  assignedTo?: string;
}

export interface ZentaoBugCreateResult {
  created: true;
  bugId?: number;
}

export interface ZentaoBugAttachmentResult {
  attached: true;
  fileName: string;
  fileId?: number;
  role?: ZentaoAttachmentRole;
}

export interface ZentaoBugCreateWithAttachmentResult extends ZentaoBugCreateResult {
  bugId: number;
  attachments: ZentaoBugAttachmentResult[];
  richText?: {
    embedded: boolean;
    screenshotFileIds: number[];
    warning?: string;
  };
}

export interface LogSubmissionNotificationInput {
  title: string;
  reason: string;
  userId: string;
}

export interface LogSubmissionNotificationReceipt {
  status: "accepted";
  occurredAt: string;
  userId: string;
}

export interface LogSubmissionNotifier {
  notify(input: LogSubmissionNotificationInput, signal?: AbortSignal): Promise<LogSubmissionNotificationReceipt>;
}

export interface LogSubmissionUserDirectory {
  resolveUserId(name: string, signal?: AbortSignal): Promise<string>;
}

export type LogSubmissionOutcome = {
  action: "create_bug";
  title: string;
  bugId: number;
  bugUrl: string;
  attachments: ZentaoBugAttachmentResult[];
  richText?: ZentaoBugCreateWithAttachmentResult["richText"];
} | {
  action: "notify_dingtalk";
  reason: string;
  steps: string[];
  notification?: LogSubmissionNotificationReceipt;
};

export interface ZentaoBugAttachment {
  category: ZentaoAttachmentCategory;
  role?: ZentaoAttachmentRole;
  fileName: string;
  mediaType: string;
  contentBase64: string;
}

export interface ZentaoBugCreateRequest {
  token: string;
  bug: ZentaoBugCreateInput;
}

export interface ZentaoBugSourceContext {
  os?: SubmissionOs;
  templateId?: string;
  templateName?: string;
  projectName?: string;
  productID?: number;
  productName?: string;
  submissionSource?: ZentaoSubmissionSource;
  assignedTo?: string;
  type?: ZentaoBugType;
  project?: number;
  execution?: number;
  severity: number;
  pri: number;
  story?: number;
}

export interface LogAnalysisEvidence {
  line: number;
  text: string;
}

export interface LogAnalysisModel {
  name: string;
  apiStyle: "responses" | "chat-completions";
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
}

export interface ApplicationAttribution {
  packageName?: string;
  observedPids: number[];
  probability: number;
  reason: string;
  evidence: LogAnalysisEvidence[];
  competingCauses: string[];
}

export interface AnalysisRoutingDecision {
  action: "create_bug" | "notify_dingtalk";
  threshold: 0.9;
  reason: string;
}

export interface LogAnalysisDraft {
  projectTemplateApplied?: boolean;
  analysisType: "deterministic" | "ai";
  title: string;
  pri: number;
  severity: number;
  summary: string;
  steps: string[];
  actualResult: string;
  expectedResult: string;
  suspectedCause: string;
  assignedTo?: string;
  confidence: number;
  applicationAttribution: ApplicationAttribution;
  routing: AnalysisRoutingDecision;
  evidence: LogAnalysisEvidence[];
  warnings: string[];
  lineCount: number;
  redacted: boolean;
  truncated: boolean;
  model?: LogAnalysisModel;
}

export interface SubmissionPrecondition {
  testVersion: string;
  osVersion: string;
}

export interface SubmissionSubmitter {
  name?: string;
  account?: string;
}

export interface LogSubmissionInput extends Omit<ZentaoBugSourceContext, "type" | "project" | "execution" | "story"> {
  submissionId?: string;
  submitter?: SubmissionSubmitter;
  previousSubmissionId?: string;
  submissionSource: ZentaoSubmissionSource;
  echo: boolean;
  precondition?: SubmissionPrecondition | null;
  prompt?: AiOneClickPromptInput;
  token: string;
  attachments: ZentaoBugAttachment[];
}

export type LogSubmissionStatus = "queued" | "analyzing" | "creating_bug" | "analyzed" | "failed";

export type LogSubmissionDecisionStatus =
  | "awaiting_confirmation"
  | "reanalyzing"
  | "created"
  | "expired";

export type LogSubmissionFailureStage = "analysis" | "notification" | "creation";

export type SubmissionOperation = "analyze" | "reanalyze" | "create_bug" | "reconcile";
export interface SubmissionAttempt {
  id: string;
  number: number;
  operation: SubmissionOperation;
  status: "queued" | "running" | "succeeded" | "failed";
  queuedAt: string;
  queueDeadlineAt: string;
  startedAt?: string;
  executionDeadlineAt?: string;
  completedAt?: string;
  owner?: string;
  leaseUntil?: string;
  requestId?: string;
  requestHash?: string;
  payload?: string;
  failure?: LogSubmissionFailure;
}

export type LogSubmissionFailureCode =
  | "QUEUE_TIMEOUT"
  | "EXECUTION_TIMEOUT"
  | "WORKER_LOST"
  | "CANCELLED"
  | "CREATION_OUTCOME_UNKNOWN"
  | "ai_disabled"
  | "ai_invalid_input"
  | "ai_busy"
  | "ai_stopped"
  | "ai_cancelled"
  | "ai_timeout"
  | "ai_authentication_failed"
  | "ai_billing_unavailable"
  | "ai_rate_limited"
  | "ai_quota_exceeded"
  | "ai_access_denied"
  | "ai_upstream_failed"
  | "ai_provider_response_invalid"
  | "ai_provider_response_incomplete"
  | "ai_provider_output_unsupported"
  | "ai_provider_refused"
  | "ai_output_json_invalid"
  | "ai_output_schema_invalid"
  | "ai_analysis_failed"
  | "notification_identity_unavailable"
  | "dingtalk_notification_failed"
  | "invalid_submission_field"
  | "zentao_bug_creation_failed"
  | "outcome_unknown";

export interface LogSubmissionFailure {
  diagnostics?: AiDiagnostics;
  stage: LogSubmissionFailureStage;
  code: LogSubmissionFailureCode;
  message: string;
  retryable: boolean;
  field?: string;
}

export interface LogSubmissionRecord {
  submitter?: SubmissionSubmitter;
  ticketTemplate?: IrisTicketTemplate;
  version?: number;
  attempts?: SubmissionAttempt[];
  creationKey?: string;
  executionStage?: LogSubmissionFailureStage;
  notificationStartedAt?: string;
  retryCount?: number;
  submissionId: string;
  previousSubmissionId?: string;
  receivedAt: string;
  startedAt?: string;
  completedAt?: string;
  sha256: string;
  source: ZentaoBugSourceContext;
  prompt?: AiOneClickPrompt;
  previousAnalysis?: LogAnalysisSnapshot;
  attachments: Array<ZentaoBugAttachment & { size: number; sha256: string }>;
  status: LogSubmissionStatus;
  echo?: boolean;
  precondition?: SubmissionPrecondition | null;
  editedPrecondition?: SubmissionPrecondition | null;
  decisionStatus?: LogSubmissionDecisionStatus;
  analysisRevision?: number;
  analysisExpiresAt?: string;
  lastDecisionRequestId?: string;
  editedAssignedTo?: string;
  editedSteps?: string[];
  editedActualResult?: string;
  editedExpectedResult?: string;
  analysis?: LogAnalysisDraft;
  outcome?: LogSubmissionOutcome;
  error?: string;
  failure?: LogSubmissionFailure;
}

export interface LogSubmissionResult {
  os?: SubmissionOs;
  serverNow?: string;
  queueDeadlineAt?: string;
  executionDeadlineAt?: string;
  attemptId?: string;
  attempts?: Array<Omit<SubmissionAttempt, "payload" | "owner" | "requestHash">>;
  submissionId: string;
  previousSubmissionId?: string;
  submissionSource?: ZentaoSubmissionSource;
  status: LogSubmissionStatus;
  echo: boolean;
  precondition?: SubmissionPrecondition | null;
  decisionStatus?: LogSubmissionDecisionStatus;
  analysisRevision?: number;
  analysisExpiresAt?: string;
  editedAssignedTo?: string;
  editedSteps?: string[];
  editedActualResult?: string;
  editedExpectedResult?: string;
  duplicate: boolean;
  sha256: string;
  templateId?: string;
  templateName?: string;
  prompt?: Omit<AiOneClickPrompt, "content">;
  product?: { id: number; name: string };
  attachments: Array<{
    category: ZentaoAttachmentCategory;
    role?: ZentaoAttachmentRole;
    fileName: string;
    mediaType: string;
    size: number;
    sha256: string;
  }>;
  receivedAt: string;
  startedAt?: string;
  completedAt?: string;
  analysis?: LogAnalysisDraft;
  outcome?: LogSubmissionOutcome;
  error?: string;
  failure?: LogSubmissionFailure;
}

export interface LogAnalysisSnapshot {
  title: string;
  pri: number;
  severity?: number;
  summary: string;
  steps: string[];
  actualResult: string;
  expectedResult: string;
  suspectedCause: string;
  assignedTo?: string;
  applicationProbability: number;
  applicationAttributionReason: string;
  competingCauses: string[];
  warnings: string[];
}

export interface ZentaoBugsEventsConfig {
  url: string;
  timeoutMs?: number;
  notificationWebhookUrl?: string;
  contactMcpUrl?: string;
  submissionKey?: Buffer;
  submissionDirectory?: string;
  submissionQueueTimeoutMs?: number;
  submissionExecutionTimeoutMs?: number;
}

export interface ZentaoBugsClient {
  findCreatedBug?(productId: number, creationKey: string, token: string,
    signal?: AbortSignal): Promise<ZentaoBugCreateWithAttachmentResult | undefined>;
  bugViewUrl(bugId: number): string;
  resolveCurrentUser(token: string, signal?: AbortSignal): Promise<{ account: string; name: string }>;
  listProducts?(token: string, signal?: AbortSignal): Promise<{ id: number; name: string }[]>;
  resolveProduct(prompt: string, token: string, signal?: AbortSignal): Promise<{ id: number; name: string }>;
  resolveAssignee(name: string, token: string,
    signal?: AbortSignal): Promise<{ account: string; name: string } | undefined>;
  createBug(input: ZentaoBugCreateInput, token: string, signal?: AbortSignal): Promise<ZentaoBugCreateResult>;
  createBugWithFiles(input: ZentaoBugCreateInput, attachments: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugCreateWithAttachmentResult>;
  attachFiles(bugId: number, attachments: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugAttachmentResult[]>;
}
