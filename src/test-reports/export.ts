import { renderTestReportDocx } from "./docx.js";
import { renderTestReportMarkdown } from "./page.js";
import type { TestReport } from "./types.js";

export type ReportExportFormat = "docx" | "md";
export interface TestReportExporter {
  export(report: TestReport, format: ReportExportFormat, signal?: AbortSignal): Promise<Buffer>;
}

export class ReportExportError extends Error {
  constructor(message: string) { super(message); }
}

export function reportExportFormat(value: string | null): ReportExportFormat | undefined {
  return value === "docx" || value === "md" ? value : undefined;
}

export function createTestReportExporter(): TestReportExporter {
  return { async export(report, format, signal) {
    if (signal?.aborted) throw new ReportExportError("下载已取消");
    if (format === "docx") return renderTestReportDocx(report);
    return Buffer.from(renderTestReportMarkdown(report), "utf8");
  } };
}
