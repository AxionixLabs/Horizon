import { platformLabel } from "../release-testing/catalog.js";
import { WORKFLOW_PROGRESS_LABELS } from "../release-testing/types.js";
import type { ReportBug, TestReportModel, TestReportApprovalState } from "./types.js";

export type ReportLifecycleState = "draft" | "pending-signature" | "signed";

export function reportApprovalState(state: TestReportApprovalState | undefined): ReportLifecycleState {
  return state === "signed" || state === "pending-signature" ? state : "draft";
}

export function reportApprovalLabel(state: TestReportApprovalState | undefined): string {
  return { draft: "草稿", signed: "已签发", "pending-signature": "待签发" }[reportApprovalState(state)];
}

/** Unsigned working reports never receive a historical version number. */
export function reportVersionLabel(report: { version?: number; approvalState?: TestReportApprovalState }): string {
  return report.approvalState === "signed" && report.version !== undefined ? `第 ${report.version} 版` : "未签发";
}

/** Three display states; availability and review history never grant workflow permissions. */
export function reportLifecycle(report: {
  approvalState?: TestReportApprovalState; signingBlockedReason?: string; invalidReason?: string; latestReportId?: string;
  supersedesReportIds?: string[]; isCurrent?: boolean; deletedAt?: string; revisedFromId?: string;
}) {
  const replaced = Boolean(report.latestReportId) || (report.isCurrent === false && !report.invalidReason);
  const state = reportApprovalState(report.approvalState), label = reportApprovalLabel(report.approvalState);
  const availability = report.deletedAt ? "deleted" : replaced ? "superseded" : report.invalidReason ? "invalid" : "available";
  const returned = report.approvalState === "returned";
  const notice = availability === "deleted" ? "报告已删除" : replaced ? "本版仅供查阅"
    : report.invalidReason ? "内容已变化，请重新生成" : returned ? "请根据退回原因修订" : "";
  const context = report.deletedAt ? "删除记录" : replaced ? "已替换" : report.invalidReason ? "需重新生成"
    : returned ? "等待主责修订" : report.revisedFromId ? "当前版本 · 修订版" : report.supersedesReportIds?.length ? "当前版本 · 重新生成" : "当前版本";
  return { state, label, availability, returned, notice, context };
}

/** Display order is shared by every format without changing the frozen report or its fingerprint. */
export function sortedReportBugs(bugs: readonly ReportBug[]): ReportBug[] {
  const priority = (bug: ReportBug) => [1, 2, 3, 4].includes(bug.priority) ? bug.priority : 5;
  const openedAt = (bug: ReportBug) => {
    const timestamp = Date.parse(bug.openedAt);
    return Number.isFinite(timestamp) ? timestamp : -Infinity;
  };
  return [...bugs].sort((left, right) => priority(left) - priority(right)
    || openedAt(right) - openedAt(left) || right.id - left.id);
}

export function reportRegressionText(model: TestReportModel): string {
  return model.regressionScopeText;
}

export function reportStatusLabel(value: string): string {
  return ({ ...WORKFLOW_PROGRESS_LABELS, pending: "待确认", "allowed-with-changes": "有条件发布", blocked: "阻塞", ready: "已生成", active: "待修复", resolved: "已解决", closed: "已关闭", "in-progress": "进行中", paused: "已暂停", completed: "已完成" } as Record<string, string>)[value] ?? value;
}

/** The scope table is frozen provenance shared by HTML, Word and Markdown. */
export const REPORT_REQUIREMENT_HEADERS = ["需求 / 类型", "测试主责", "平台 / 提测版本", "测试进度"];

type ReportRequirement = NonNullable<TestReportModel["requirements"]>[number];

/** Frozen requirement rows with the same task grouping used by the HTML scope table. */
export interface ReportRequirementTableRow {
  task: ReportRequirement;
  platform: ReportRequirement["platforms"][number];
  first: boolean;
  rowSpan: number;
}

export function reportRequirementTableRows(model: TestReportModel): ReportRequirementTableRow[] {
  return (model.requirements ?? []).flatMap(task => task.platforms.map((platform, index) => ({
    task, platform, first: index === 0, rowSpan: task.platforms.length,
  })));
}

export interface ReportRequirementTableGroup {
  task: ReportRequirement;
  rows: ReportRequirementTableRow[];
}

export function reportRequirementTableGroups(model: TestReportModel): ReportRequirementTableGroup[] {
  return reportRequirementTableRows(model).reduce<ReportRequirementTableGroup[]>((groups, row) => {
    if (row.first) groups.push({ task: row.task, rows: [] });
    groups[groups.length - 1]!.rows.push(row);
    return groups;
  }, []);
}

/** Summarize mixed types without concatenating every type on the report cover. */
export function reportTaskTypeLabel(model: TestReportModel): string {
  const types = [...new Set(model.requirements?.map(task => task.testType))];
  return types.length > 1 ? `${types.length} 类任务` : types[0] ?? model.document.testType;
}

/** Keep combined reports readable in compact metadata and signing surfaces. */
export function reportTaskDisplayLabel(model: TestReportModel): string {
  const count = model.requirements?.length ?? 0;
  return count > 1 ? `${count} 个关联需求` : model.document.taskTitle;
}

export function reportRequirementRows(model: TestReportModel): string[][] {
  return reportRequirementTableRows(model).map(({ task, platform }) => [`${task.title}\n${task.testType}`, task.owner,
    `${platformLabel(platform.platform)} · ${platform.version || "未填写版本"}`, platform.status === "completed" ? "内测已完成" : reportStatusLabel(platform.status)]);
}
