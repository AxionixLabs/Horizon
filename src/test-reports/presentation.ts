import { WORKFLOW_PROGRESS_LABELS } from "../release-testing/types.js";
import type { ReportBug, TestReportModel, TestReportApprovalState } from "./types.js";

export type ReportLifecycleState = "draft" | "pending-signature" | "returned" | "signed" | "invalid" | "superseded" | "deleted";

export function reportApprovalLabel(state: TestReportApprovalState | undefined): string {
  return state === "returned" ? "已打回" : state === "signed" ? "已签发" : state === "pending-signature" ? "待签发" : "待确认";
}

/** Approval history and snapshot availability are separate: a returned report remains returned after replacement. */
export function reportLifecycle(report: {
  approvalState?: TestReportApprovalState; signingBlockedReason?: string; invalidReason?: string; latestReportId?: string;
  supersedesReportIds?: string[]; isCurrent?: boolean; deletedAt?: string; revisedFromId?: string;
}) {
  const replaced = Boolean(report.latestReportId) || (report.isCurrent === false && !report.invalidReason);
  const state: ReportLifecycleState = report.deletedAt ? "deleted" : report.approvalState === "returned" ? "returned"
    : replaced ? "superseded" : report.invalidReason ? "invalid" : report.approvalState === "signed" ? "signed" : report.approvalState === "pending-signature" ? "pending-signature" : "draft";
  const label = { deleted: "已删除", returned: "已打回", superseded: "已被新版替换", invalid: "已失效", signed: "已签发", "pending-signature": "待签发", draft: "待确认" }[state];
  const context = report.deletedAt ? "删除记录" : replaced ? (state === "returned" ? "已生成新版" : `原状态：${reportApprovalLabel(report.approvalState)}`)
    : state === "returned" ? "等待主责修订" : state === "invalid" ? "需重新生成"
    : report.isCurrent === false ? "历史版本" : report.revisedFromId ? "当前版本 · 修订版" : report.supersedesReportIds?.length ? "当前版本 · 重新生成" : state === "draft" ? "等待主责确认" : "当前版本";
  return { state, label, context };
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
