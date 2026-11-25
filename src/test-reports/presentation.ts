import { WORKFLOW_PROGRESS_LABELS } from "../release-testing/types.js";
import type { TestReportModel } from "./types.js";

export function reportRegressionText(model: TestReportModel): string {
  return model.regressionScopeText ?? model.regressionScope.map(item => `${item.module}：${item.points}`).join("\n\n");
}

export function reportStatusLabel(value: string): string {
  return ({ ...WORKFLOW_PROGRESS_LABELS, pending: "待评估", "allowed-with-changes": "有条件发布", blocked: "阻塞", ready: "已生成", active: "待修复", resolved: "已解决", closed: "已关闭", "in-progress": "进行中", paused: "已暂停", completed: "已完成" } as Record<string, string>)[value] ?? value;
}
