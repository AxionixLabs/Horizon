import { WORKFLOW_PROGRESS_LABELS } from "../release-testing/types.js";
import type { ReportBug, TestReportModel, TestReportApprovalState } from "./types.js";

export function reportApprovalLabel(state: TestReportApprovalState | undefined): string {
  return state === "returned" ? "已打回" : state === "signed" ? "已签发" : "待签发";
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
  return ({ ...WORKFLOW_PROGRESS_LABELS, pending: "待评估", "allowed-with-changes": "有条件发布", blocked: "阻塞", ready: "已生成", active: "待修复", resolved: "已解决", closed: "已关闭", "in-progress": "进行中", paused: "已暂停", completed: "已完成" } as Record<string, string>)[value] ?? value;
}
