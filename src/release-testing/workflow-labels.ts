import type { WorkflowProgress, WorkflowProgressStatus } from "./types.js";

/** Shared by editable status options, activity records and frozen notification content. */
export function workflowStatusLabels(stage: WorkflowProgress): Record<WorkflowProgressStatus, string> {
  return {
    "in-progress": stage === "development-running" ? "开发中" : stage === "self-testing" ? "自测中" : "测试中",
    blocked: "待修复",
    paused: "已暂停",
    completed: "已完成",
  };
}

export function progressBlockersLabel(status: WorkflowProgressStatus): string {
  return status === "paused" ? "暂停原因" : "阻塞说明";
}

export const PAUSED_REASON_REQUIRED = "暂停状态必须填写暂停原因";
