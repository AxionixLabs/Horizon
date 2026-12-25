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

export function bugLink(id?: number, link?: string) {
  if (!id || !link || !URL.canParse(link)) return;
  const url = new URL(link);
  if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password
    && url.pathname.endsWith("/bug-view-" + id + ".html")) return url.origin + url.pathname;
}

type RestartReason = "failed" | "expired";
export type SubmissionGroup = { groupId: string; restartReason?: RestartReason };

export function submissionGroup(record: LogSubmissionRecord, records: Iterable<LogSubmissionRecord>,
  groups: ReadonlyMap<string, SubmissionGroup>): SubmissionGroup {
  const own = { groupId: record.submissionId };
  const account = record.submitter?.account;
  if (!account || !record.source.productID) return own;
  const explicit = record.previousSubmissionId;
  if (!explicit && !/^[a-f0-9]{64}$/.test(record.sha256)) return own;
  let prior: LogSubmissionRecord | undefined;
  for (const other of records) {
    if (other.submitter?.account !== account || other.source.productID !== record.source.productID
      || other.receivedAt >= record.receivedAt) continue;
    if (explicit ? other.submissionId !== explicit : other.sha256 !== record.sha256
      || other.source.os !== record.source.os || other.source.templateId !== record.source.templateId
      || other.source.templateName !== record.source.templateName
      || other.precondition?.testVersion !== record.precondition?.testVersion
      || other.precondition?.osVersion !== record.precondition?.osVersion) continue;
    if (!prior || other.receivedAt > prior.receivedAt
      || (other.receivedAt === prior.receivedAt && other.submissionId > prior.submissionId)) prior = other;
  }
  if (!prior || prior.outcome?.action === "create_bug") return own;
  const failed = prior.status === "failed";
  if (!failed && (prior.outcome || !["awaiting_confirmation", "expired"].includes(prior.decisionStatus ?? ""))) return own;
  const end = failed ? prior.completedAt : prior.analysisExpiresAt;
  const delay = Date.parse(record.receivedAt) - Date.parse(end ?? "");
  if (!Number.isFinite(delay) || delay < 0 || delay > 86400000) return own;
  return { groupId: groups.get(prior.submissionId)?.groupId ?? prior.submissionId, restartReason: failed ? "failed" : "expired" };
}

export function historyItem(record: LogSubmissionRecord, reanalysisCount = record.attempts?.filter(
  attempt => attempt.operation === "reanalyze" && attempt.requestHash !== "retry").length ?? 0,
  group: SubmissionGroup = { groupId: record.submissionId }) {
  const { account, name } = record.submitter ?? {};
  const submitterKey = account ? "account:" + account : name ? "name:" + name : "unknown";
  const created = record.outcome?.action === "create_bug" && !!record.outcome.bugId;
  const failed = record.status === "failed";
  const expired = record.decisionStatus === "expired" || (record.decisionStatus === "awaiting_confirmation"
    && Date.parse(record.analysisExpiresAt ?? "") <= Date.now());
  const duration = Date.parse(record.completedAt ?? "") - Date.parse(record.startedAt ?? record.receivedAt);
  const diagnostics = (record.attempts?.length ? record.attempts : [{ number: 1, failure: record.failure }])
    .flatMap(({ number, failure }) => failure?.diagnostics
      ? [{ attempt: number, code: failure.code, ...failure.diagnostics }] : []);
  return {
    ...group,
    ...(diagnostics.length ? { diagnostics } : {}),
    submitterKey, submitterName: name, submitterAccount: account, reanalysisCount,
    creationMode: created ? (record.echo === false ? "automatic" : "confirmed") : null,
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
    bugUrl: record.outcome?.action === "create_bug" ? bugLink(record.outcome.bugId, record.outcome.bugUrl) : undefined,
    bugId: record.outcome?.action === "create_bug" ? record.outcome.bugId : undefined,
  };
}

export type HistoryItem = ReturnType<typeof historyItem>;
function usage() {
  return { total: 0, independent: 0, converted: 0, restartedAfterFailure: 0, restartedAfterExpiry: 0,
    reanalysisCount: 0, confirmed: 0, automatic: 0, pending: 0, expired: 0, failed: 0 };
}

function addUsage(counts: ReturnType<typeof usage>, row: HistoryItem, first: boolean, converted: boolean) {
  if (first) counts.independent++;
  if (converted) counts.converted++;
  if (row.restartReason === "failed") counts.restartedAfterFailure++;
  if (row.restartReason === "expired") counts.restartedAfterExpiry++;
  counts.total++;
  counts.reanalysisCount += row.reanalysisCount;
  if (row.creationMode === "confirmed") counts.confirmed++;
  if (row.creationMode === "automatic") counts.automatic++;
  if (row.status === "待确认") counts.pending++;
  if (row.status === "已过期") counts.expired++;
  if (row.status === "失败") counts.failed++;
}

export function withRate<T extends ReturnType<typeof usage>>(counts: T) {
  return { ...counts, conversionRate: counts.independent ? counts.converted / counts.independent : null };
}

export function summary(rows: HistoryItem[], query: URLSearchParams) {
  const search = query.get("q")?.trim().toLowerCase();
  const mode = query.get("mode");
  const status = query.get("status");
  const submitter = query.get("submitter");
  const groupId = query.get("groupId");
  const creationMode = query.get("creationMode");
  const project = query.get("project");
  const filtered = rows.filter(row => (!mode || row.mode === mode) && (!status || row.status === status)
    && (!submitter || row.submitterKey === submitter) && (!creationMode || row.creationMode === creationMode)
    && (!project || row.project === project) && (!groupId || row.groupId === groupId)
    && (!search || [row.submitterName, row.submitterAccount, row.project, row.title, row.id, row.groupId, row.failure, String(row.bugId ?? ""),
      ...row.diagnostics?.flatMap(item => [item.requestId, item.networkCode, item.providerCode, String(item.httpStatus ?? "")]) ?? []]
      .some(v => v?.toLowerCase().includes(search))))
    .sort((a, b) => b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
  const failures = new Map<string, number>();
  const totals = usage();
  const groups = new Set<string>(), successful = new Set<string>();
  const people = new Map<string, ReturnType<typeof usage> & { key: string; name: string; account?: string }>();
  let creationFailed = 0, ms = 0, measured = 0;
  for (const row of filtered) {
    const key = row.submitterKey;
    const person = people.get(key) ?? { ...usage(), key, account: row.submitterAccount,
      name: row.submitterName || row.submitterAccount || "未知用户" };
    people.set(key, person);
    const first = !groups.has(row.groupId);
    const converted = !!row.creationMode && !successful.has(row.groupId);
    groups.add(row.groupId);
    if (converted) successful.add(row.groupId);
    addUsage(person, row, first, converted);
    addUsage(totals, row, first, converted);
    if (row.creationFailed) creationFailed++;
    if (row.failure) {
      failures.set(row.failure, (failures.get(row.failure) ?? 0) + 1);
    }
    if (row.duration !== null) { ms += row.duration; measured++; }
  }
  const page = Math.max(1, Math.min(Math.ceil(filtered.length / 15), Math.floor(Number(query.get("page"))) || 1));
  return { ...withRate(totals), created: totals.confirmed + totals.automatic, creationFailed,
    projects: [...new Set(rows.filter(row => !mode || row.mode === mode).map(row => row.project))].sort(),
    userCount: people.size - Number(people.has("unknown")),
    users: [...people.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key)).map(withRate),
    averageMs: measured ? Math.round(ms / measured) : null,
    failures: [...failures].sort((a, b) => b[1] - a[1]), page, items: filtered.slice((page - 1) * 15, page * 15) };
}

export type HistoryPage = ReturnType<typeof summary>;
