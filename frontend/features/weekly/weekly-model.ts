import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS, type WeeklyReportPreview } from "../../../src/weekly-report/types.js";

export const connectionPattern = /^[0-9a-f-]{36}$/i;
export interface WeeklyProfile { id: string; name: string; group: string; position: string }
export function parseProfile(value: unknown): WeeklyProfile {
  const v = value as Partial<WeeklyProfile> | null;
  if (!v || typeof v.id !== "string" || !connectionPattern.test(v.id) || typeof v.name !== "string"
    || !WEEKLY_REPORT_GROUPS.some(group => group === v.group) || !WEEKLY_REPORT_POSITIONS.some(position => position === v.position)) throw new Error("个人配置返回不完整，请重新载入。");
  return v as WeeklyProfile;
}
export function parsePreview(value: unknown, connectionId: string): WeeklyReportPreview {
  const v = value as Partial<WeeklyReportPreview> | null;
  if (!v || v.connectionId !== connectionId || typeof v.runId !== "string" || !v.runId
    || typeof v.name !== "string" || typeof v.group !== "string" || typeof v.position !== "string"
    || !v.current || typeof v.current.start !== "string" || typeof v.current.end !== "string"
    || typeof v.targetTable?.name !== "string" || !Array.isArray(v.items)
    || !v.items.every(item => item && typeof item.content === "string" && typeof item.progress === "string" && typeof item.nextWeek === "string" && typeof item.planDueDate === "string")) {
    throw new Error("预览返回不完整，暂不能写回，请重新生成。");
  }
  return v as WeeklyReportPreview;
}
export function weeklyError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const labels: Record<string, string> = {
    "weekly report source unavailable": "任务表连接不可用，请更新 MCP 后重试。",
    "weekly report AI summary unavailable": "AI 摘要暂不可用，请稍后重新生成。",
    "weekly report request failed": "周报服务暂不可用，请稍后重试。",
    "login_required": "钉钉登录已失效，请重新扫码。",
    "upstream_unavailable": "钉钉登录服务暂不可用，请稍后重试。",
    "invalid_response": "钉钉返回的数据无法识别，请重新扫码。",
  };
  return labels[message] ?? (/^[\u4e00-\u9fff]/.test(message) && !/https?:|key=/i.test(message) ? message : "操作未完成，请检查配置或稍后重试。");
}
