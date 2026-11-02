export const ZENTAO_BUG_TYPES = ["codeerror", "config", "install", "security", "performance", "standard",
  "automation", "designdefect", "others"] as const;

export const ZENTAO_ATTACHMENT_CATEGORIES = ["log", "screen_recording", "screenshot", "other"] as const;
export const ZENTAO_SUBMISSION_SOURCES = ["manual_review", "ai_one_click"] as const;

export type ZentaoBugType = typeof ZENTAO_BUG_TYPES[number];
export type ZentaoAttachmentCategory = typeof ZENTAO_ATTACHMENT_CATEGORIES[number];
export type ZentaoSubmissionSource = typeof ZENTAO_SUBMISSION_SOURCES[number];

export interface AiOneClickPrompt {
  content: string;
  defectOccurredAt: string;
  packageName: string;
  openedBuild: ["trunk"];
  sha256: string;
}

export interface ZentaoBugCreateInput {
  productID: number;
  title: string;
  openedBuild: string[];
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
}

export interface ZentaoBugCreateWithAttachmentResult extends ZentaoBugCreateResult {
  bugId: number;
  attachments: ZentaoBugAttachmentResult[];
  richText?: {
    embedded: boolean;
    screenshotFileIds: number[];
  };
}

export interface ZentaoBugAttachment {
  category: ZentaoAttachmentCategory;
  fileName: string;
  mediaType: string;
  contentBase64: string;
}

export interface ZentaoBugCreateRequest {
  token: string;
  bug: ZentaoBugCreateInput;
}

export interface ZentaoBugSourceContext {
  productID: number;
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
  analysisType: "deterministic" | "ai";
  title: string;
  summary: string;
  steps: string[];
  actualResult: string;
  expectedResult: string;
  suspectedCause: string;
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

export interface LogSubmissionInput extends ZentaoBugSourceContext {
  submissionId?: string;
  submissionSource: ZentaoSubmissionSource;
  prompt?: AiOneClickPrompt;
  token: string;
  attachments: ZentaoBugAttachment[];
}

export type LogSubmissionStatus = "queued" | "analyzing" | "analyzed" | "failed";

export interface LogSubmissionRecord {
  submissionId: string;
  receivedAt: string;
  startedAt?: string;
  completedAt?: string;
  sha256: string;
  source: ZentaoBugSourceContext;
  prompt?: AiOneClickPrompt;
  attachments: Array<ZentaoBugAttachment & { size: number; sha256: string }>;
  status: LogSubmissionStatus;
  analysis?: LogAnalysisDraft;
  error?: string;
}

export interface LogSubmissionResult {
  submissionId: string;
  submissionSource?: ZentaoSubmissionSource;
  status: LogSubmissionStatus;
  duplicate: boolean;
  sha256: string;
  prompt?: Omit<AiOneClickPrompt, "content">;
  attachments: Array<{
    category: ZentaoAttachmentCategory;
    fileName: string;
    mediaType: string;
    size: number;
    sha256: string;
  }>;
  receivedAt: string;
  startedAt?: string;
  completedAt?: string;
  analysis?: LogAnalysisDraft;
  error?: string;
}

export interface ZentaoBugsEventsConfig {
  url: string;
  timeoutMs?: number;
}

export interface ZentaoBugsClient {
  createBug(input: ZentaoBugCreateInput, token: string, signal?: AbortSignal): Promise<ZentaoBugCreateResult>;
  createBugWithFiles(input: ZentaoBugCreateInput, attachments: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugCreateWithAttachmentResult>;
  attachFiles(bugId: number, attachments: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugAttachmentResult[]>;
}
