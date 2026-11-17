export const WEEKLY_REPORT_GROUPS = ["AI组", "APP组", "Web组"] as const;
export type WeeklyReportGroup = (typeof WEEKLY_REPORT_GROUPS)[number];

export const WEEKLY_REPORT_POSITIONS = [
  "Web测试", "AI测试", "App测试", "AI开发", "iOS开发", "Android开发", "PC端开发", "Web后端开发", "Web前端开发", "App后台开发",
  "App产品/项目", "Web产品/项目", "UI设计", "AI 产品",
] as const;
export type WeeklyReportPosition = (typeof WEEKLY_REPORT_POSITIONS)[number];

export type WeeklyReportMcpStage = "check_14" | "writeback_1630";
export type WeeklyReportMcpStageStatus = "passed" | "failed";

export interface WeeklyReportConnection {
  id: string;
  name: string;
  group: WeeklyReportGroup;
  position: WeeklyReportPosition;
  encryptedUrl: string;
  createdAt: string;
  updatedAt: string;
  mcpFailureKey?: string;
  mcpFailureStartedAt?: string;
  mcpFailureNotifiedAt?: string;
  mcpFailureFinalNotifiedAt?: string;
  mcpCheckPeriodEnd?: string;
  mcpCheckStage?: WeeklyReportMcpStage;
  mcpCheckStatus?: WeeklyReportMcpStageStatus;
  mcpCheckedAt?: string;
}

export interface WeeklyReportPeriod {
  start: string;
  end: string;
  workdays: string[];
}

export interface WeeklyReportPreview {
  runId?: string;
  connectionId: string;
  name: string;
  group: WeeklyReportGroup;
  position: WeeklyReportPosition;
  current: WeeklyReportPeriod;
  previous: WeeklyReportPeriod;
  thisWeek: string[];
  unfinished: string[];
  longTerm: string[];
  nextWeek: string;
  planDueDate: string;
  items: Array<{ content: string; progress: string; nextWeek: string; planDueDate: string; longTerm: boolean }>;
  targetTable: { baseId: string; tableId: string; name: string };
  targetRecordId?: string;
  targetRootRecordId?: string;
  generatedAt: string;
}

export interface WeeklyReportEventPayload {
  runId: string;
  name: string;
  group: WeeklyReportGroup;
  position: WeeklyReportPosition;
  period: WeeklyReportPeriod;
  reportTable: { baseId: string; tableId: string; name: string };
  itemCount: number;
  longTermCount: number;
}

export interface WeeklyReportMcpFailureEventPayload {
  name: string;
  connectionId: string;
  failureStartedAt: string;
  stage: WeeklyReportMcpStage;
}

export interface WeeklyReportRun {
  id: string;
  connectionId: string;
  periodStart: string;
  periodEnd: string;
  status: "preview" | "applied" | "failed";
  preview: WeeklyReportPreview;
  createdAt: string;
  appliedAt?: string;
}
