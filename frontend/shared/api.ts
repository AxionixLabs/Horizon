import type { WorkflowBoard } from "../../src/release-testing/types.js";

export async function loadBoard(signal: AbortSignal): Promise<WorkflowBoard> {
  const response = await fetch("/api/v1/management/board", { signal, headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("数据暂时无法加载，请稍后重试");
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || !["projects", "candidates", "stages", "targets", "evidence", "attachments"].every(key => Array.isArray((value as Record<string, unknown>)[key]))
    || !("metrics" in value) || !value.metrics) throw new Error("数据格式不完整，请刷新重试");
  return value as WorkflowBoard;
}
