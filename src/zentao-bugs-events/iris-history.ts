import type { LogSubmissionRecord } from "./types.js";
import { sanitizeLogContent } from "./log-analysis.js";

export function mask(text: string) {
  const scrubbed = text
    .replace(/((?:authorization|cookie|set-cookie|密码|密钥|令牌|token|secret|password|api[_-]?key)["']?\s*[:=：]\s*)[^\n]+/gi, "$1[已脱敏]")
    .replace(/\b1[3-9]\d{9}\b/g, "[手机号]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP]")
    .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/gi, "$1?[已脱敏]")
    .replace(/((?:开发(?:负责人|人员|工程师)?|指派人|指派给|负责人|姓名|账号|assignedTo|realname)["']?\s*(?:为|是|[:：=])\s*["']?)[\w.\-\u4e00-\u9fff]+/gi, "$1[已脱敏]")
    .replace(/((?:(?:Android|安卓|iOS|苹果|Windows|PC)\s*开发|指派给)[ \t]*)\p{Script=Han}{2,4}(?=[ \t]*(?:[;；。]|$))/gimu, "$1[已脱敏]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [已脱敏]");
  return sanitizeLogContent(scrubbed).content;
}

export function historyItem(record: LogSubmissionRecord) {
  const created = record.outcome?.action === "create_bug" && !!record.outcome.bugId;
  const failed = record.status === "failed";
  const expired = record.decisionStatus === "expired" || (record.decisionStatus === "awaiting_confirmation"
    && Date.parse(record.analysisExpiresAt ?? "") <= Date.now());
  const duration = Date.parse(record.completedAt ?? "") - Date.parse(record.startedAt ?? record.receivedAt);
  const diagnostics = (record.attempts?.length ? record.attempts : [{ number: 1, failure: record.failure }])
    .flatMap(({ number, failure }) => failure?.diagnostics
      ? [{ attempt: number, code: failure.code, ...failure.diagnostics }] : []);
  return {
    ...(diagnostics.length ? { diagnostics } : {}),
    id: record.submissionId, time: record.receivedAt, mode: record.source.submissionSource ?? "manual_review",
    project: record.source.projectName || record.source.productName || "未识别项目",
    title: mask(record.analysis?.title ?? "").slice(0, 120),
    status: created ? "已建单" : failed ? "失败" : record.outcome?.action === "notify_dingtalk" ? "转通知"
      : expired ? "已过期" : record.decisionStatus === "awaiting_confirmation" ? "待确认"
      : record.status === "analyzed" ? "已分析" : "处理中",
    duration: Number.isFinite(duration) && duration >= 0 ? duration : null,
    failure: failed ? record.failure?.code ?? "unknown" : null,
    creationFailed: failed && record.failure?.stage === "creation" && !["outcome_unknown", "CREATION_OUTCOME_UNKNOWN"].includes(record.failure.code),
    template: record.analysis?.projectTemplateApplied,
    bugId: record.outcome?.action === "create_bug" ? record.outcome.bugId : undefined,
  };
}

export type HistoryItem = ReturnType<typeof historyItem>;
export function summary(rows: HistoryItem[], query: URLSearchParams) {
  const search = query.get("q")?.trim().toLowerCase();
  const mode = query.get("mode");
  const status = query.get("status");
  const filtered = rows.filter(row => (!mode || row.mode === mode) && (!status || row.status === status)
    && (!search || [row.project, row.title, row.id, row.failure, String(row.bugId ?? ""),
      ...row.diagnostics?.flatMap(item => [item.requestId, item.networkCode, item.providerCode, String(item.httpStatus ?? "")]) ?? []]
      .some(v => v?.toLowerCase().includes(search))))
    .sort((a, b) => b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
  const failures = new Map<string, number>();
  let created = 0, creationFailed = 0, failed = 0, ms = 0, measured = 0;
  for (const row of filtered) {
    if (row.status === "已建单") created++;
    if (row.creationFailed) creationFailed++;
    if (row.failure) {
      failures.set(row.failure, (failures.get(row.failure) ?? 0) + 1);
      failed++;
    }
    if (row.duration !== null) { ms += row.duration; measured++; }
  }
  const page = Math.max(1, Math.min(Math.ceil(filtered.length / 15), Math.floor(Number(query.get("page"))) || 1));
  return { total: filtered.length, created, creationFailed, failed, averageMs: measured ? Math.round(ms / measured) : null,
    failures: [...failures].sort((a, b) => b[1] - a[1]), page, items: filtered.slice((page - 1) * 15, page * 15) };
}

export type HistoryPage = ReturnType<typeof summary>;
