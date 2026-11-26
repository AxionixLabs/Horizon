import type { ReportContentFields, ReportContentInput, TestReport } from "./types.js";
import { reportRegressionText } from "./presentation.js";

export class ReportContentValidationError extends Error {}

export function editableReportContent(report: TestReport): ReportContentFields {
  return { reportTitle: report.model.document.reportTitle, conclusion: report.model.conclusion.reviewText,
    risks: [...report.model.risks], versionContents: report.model.versionContents.map(item => ({ title: item.title, conclusion: item.conclusion ?? "" })),
    regressionScopeText: reportRegressionText(report.model), bugIds: report.model.bugs.map(bug => bug.id) };
}

/** Keep the generated source available so an accidentally excluded BUG can be restored. */
export function reportSourceBugs(report: TestReport) {
  return report.contentHistory?.[0]?.previousModel.bugs ?? report.model.bugs;
}

export function parseReportContent(input: unknown): ReportContentInput {
  const fail = (message: string): never => { throw new ReportContentValidationError(message); };
  const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail("报告正文格式无效");
  const text = (value: unknown, label: string, max: number, required = false) => {
    if (typeof value !== "string" || value.length > max || (required && !value.trim())) fail(`${label}${required ? "不能为空，且" : ""}最多 ${max} 字`);
    return (value as string).trim();
  };
  const value = record(input);
  const keys = ["reportTitle", "conclusion", "risks", "versionContents", "regressionScopeText", "bugIds", "expectedRevision"];
  if (Object.keys(value).some(key => !keys.includes(key))) fail("报告正文包含不支持的字段");
  if (!Number.isSafeInteger(value.expectedRevision) || Number(value.expectedRevision) < 0) fail("请提供当前报告版本");
  if (!Array.isArray(value.risks) || value.risks.length > 100) fail("风险说明最多 100 项");
  if (!Array.isArray(value.versionContents) || value.versionContents.length > 100) fail("版本内容最多 100 项");
  if (!Array.isArray(value.bugIds) || value.bugIds.length > 10000 || value.bugIds.some(id => !Number.isSafeInteger(id) || id < 1)
    || new Set(value.bugIds).size !== value.bugIds.length) fail("遗留缺陷选择无效");
  return { expectedRevision: value.expectedRevision as number,
    reportTitle: text(value.reportTitle, "报告标题", 300, true), conclusion: text(value.conclusion, "测试结论", 10000, true),
    risks: (value.risks as unknown[]).map(item => text(item, "风险说明", 2000, true)),
    versionContents: (value.versionContents as unknown[]).map(item => { const row = record(item);
      if (Object.keys(row).some(key => !["title", "conclusion"].includes(key))) fail("版本内容包含不支持的字段");
      return { title: text(row.title, "版本内容", 10000, true), conclusion: text(row.conclusion, "版本结论", 2000) }; }),
    regressionScopeText: text(value.regressionScopeText, "通用回归范围", 50000), bugIds: value.bugIds as number[] };
}
