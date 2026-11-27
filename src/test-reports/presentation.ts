import { WORKFLOW_PROGRESS_LABELS } from "../release-testing/types.js";
import type { ReportBug, TestReportModel, TestReportApprovalState } from "./types.js";

export function reportApprovalLabel(state: TestReportApprovalState | undefined): string {
  return state === "returned" ? "已打回" : state === "signed" ? "已签发" : "待签发";
}

/** Approval history and snapshot availability are separate: a returned report remains returned after replacement. */
export function reportLifecycle(report: {
  approvalState?: TestReportApprovalState; signingBlockedReason?: string; latestReportId?: string;
  supersedesReportIds?: string[]; isCurrent?: boolean; deletedAt?: string;
}) {
  const replaced = Boolean(report.latestReportId) || (report.isCurrent === false && !report.signingBlockedReason);
  const state = report.deletedAt ? "deleted" : report.approvalState === "returned" ? "returned"
    : replaced ? "superseded" : report.signingBlockedReason ? "invalid" : report.approvalState === "signed" ? "signed" : "pending-signature";
  const label = { deleted: "已删除", returned: "已打回", superseded: "已被新版替换", invalid: "已失效", signed: "已签发", "pending-signature": "待签发" }[state];
  const context = report.deletedAt ? "删除记录" : replaced ? (state === "returned" ? "已生成新版" : `原状态：${reportApprovalLabel(report.approvalState)}`)
    : state === "returned" ? "等待重新生成" : state === "invalid" ? "需重新生成"
    : report.isCurrent === false ? "历史版本" : report.supersedesReportIds?.length ? "当前版本 · 重新生成" : "当前版本";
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
  return model.regressionScopeText ?? model.regressionScope.map(item => `${item.module}：${item.points}`).join("\n\n");
}

export function reportStatusLabel(value: string): string {
  return ({ ...WORKFLOW_PROGRESS_LABELS, pending: "待签发", "allowed-with-changes": "有条件发布", blocked: "阻塞", ready: "已生成", active: "待修复", resolved: "已解决", closed: "已关闭", "in-progress": "进行中", paused: "已暂停", completed: "已完成" } as Record<string, string>)[value] ?? value;
}
