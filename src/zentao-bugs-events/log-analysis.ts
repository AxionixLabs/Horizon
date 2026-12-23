import type { IrisTicketTemplate } from "../ai-settings/iris-config.js";
import { createHash } from "node:crypto";
import type { AiImageMediaType } from "../ai/types.js";
import type { AiOneClickPrompt, LogAnalysisDraft, LogAnalysisEvidence, LogAnalysisSnapshot,
  ZentaoSubmissionSource } from "./types.js";

const MAX_LINES = 20_000;
const MAX_EVIDENCE = 8;

function redact(line: string): { text: string; changed: boolean } {
  let changed = false;
  const replace = (pattern: RegExp, replacement: string) => {
    const next = line.replace(pattern, replacement);
    if (next !== line) changed = true;
    line = next;
  };
  replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, "$1[REDACTED]");
  replace(/((?:password|passwd|token|secret|api[_-]?key|access[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]");
  replace(/((?:accountId|userId|phoneNumber|mobile|nickname|avatar|appleId|googleId|traceId)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,\s}\]]+)/gi,
    "$1[REDACTED]");
  replace(/\b(?:sk-[\w.-]{8,}|glpat-[\w-]+)\b/g, "[REDACTED]");
  replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[EMAIL]");
  return { text: line, changed };
}

function cleanLine(line: string): { text: string; changed: boolean } {
  const cleaned = line.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  const result = redact(cleaned);
  return { text: result.text, changed: result.changed || cleaned !== line };
}

export function sanitizeLogContent(content: string): { content: string; redacted: boolean } {
  let redacted = false;
  const sanitized = content.replace(/\r\n?/g, "\n").split("\n").map(line => {
    const result = cleanLine(line);
    redacted ||= result.changed;
    return result.text;
  }).join("\n");
  return { content: sanitized, redacted };
}

function bounded(value: string, max: number): string {
  const characters = Array.from(value.trim());
  return characters.length > max ? characters.slice(0, max - 1).join("") + "…" : characters.join("");
}

function message(line: string): string {
  return bounded(line
    .replace(/^\s*(?:\d{4}-\d{2}-\d{2}[ T])?\d{2}:\d{2}:\d{2}(?:\.\d+)?\s*/i, "")
    .replace(/^\s*\[[^\]]+\]\s*/, "")
    .replace(/^\s*(?:fatal|error|exception|crash|anr)\s*[:|-]?\s*/i, ""), 180);
}

function isError(line: string): boolean {
  return /\b(?:fatal|error|exception|crash|anr|assert(?:ion)? failed)\b/i.test(line)
    || /(?:闪退|崩溃|异常|错误|失败)/.test(line);
}

function isStep(line: string): boolean {
  return /\b(?:step|action|tap|click|swipe|open|close|select|launch)\b/i.test(line)
    || /(?:步骤|点击|打开|关闭|切换|滑动|选择|进入|退出)/.test(line);
}

export interface LogAnalyzer {
  analyze(content: string, fileName: string, context: LogAnalysisContext,
    signal?: AbortSignal): Promise<LogAnalysisDraft> | LogAnalysisDraft;
}

export interface LogAnalysisContext {
  ticketTemplate?: IrisTicketTemplate;
  templateName?: string;
  projectName?: string;
  submissionId?: string;
  submissionSource: ZentaoSubmissionSource;
  assignedTo?: string;
  prompt?: AiOneClickPrompt;
  userRemark?: string;
  previousAnalysis?: LogAnalysisSnapshot;
  referenceImages?: Array<{
    fileName: string;
    mediaType: AiImageMediaType;
    contentBase64: string;
  }>;
  referenceImageWarnings?: string[];
}

export class DeterministicLogAnalyzer implements LogAnalyzer {
  analyze(content: string, fileName: string): LogAnalysisDraft {
    const rawLines = content.replace(/\r\n?/g, "\n").split("\n");
    const truncated = rawLines.length > MAX_LINES;
    const sourceLines = rawLines.slice(0, MAX_LINES);
    let redacted = false;
    const lines = sourceLines.map((line, index) => {
      const result = cleanLine(line);
      redacted ||= result.changed;
      return { line: index + 1, text: result.text.trim() };
    }).filter(item => item.text);
    const errors = lines.filter(item => isError(item.text));
    const steps = lines.filter(item => isStep(item.text)).slice(0, 8).map(item => bounded(message(item.text), 160));
    const firstError = errors[0];
    const evidenceLines = new Map<number, string>();
    for (const error of errors) {
      evidenceLines.set(error.line, error.text);
      for (let offset = 1; offset <= 3; offset++) {
        const next = lines.find(item => item.line === error.line + offset);
        if (!next || !/^\s*(?:at\s|caused by:|suppressed:|\.\.\.\s|#\d+\s)/i.test(next.text)) break;
        evidenceLines.set(next.line, next.text);
      }
      if (evidenceLines.size >= MAX_EVIDENCE) break;
    }
    const errorEvidence: LogAnalysisEvidence[] = [...evidenceLines.entries()].slice(0, MAX_EVIDENCE)
      .map(([line, text]) => ({ line, text: bounded(text, 240) }));
    const title = firstError ? message(firstError.text) : `${fileName} 中未识别到明确异常`;
    const warnings: string[] = [];
    if (!errors.length) warnings.push("未识别到明确的错误、异常或崩溃关键字，需要人工确认。");
    if (!steps.length) warnings.push("日志中没有可还原的操作步骤，当前步骤仅能依赖人工补充。");
    if (redacted) warnings.push("日志中包含疑似凭据或个人信息，已在分析副本中脱敏。");
    if (truncated) warnings.push(`日志超过 ${MAX_LINES} 行，后续内容未参与分析。`);
    const confidence = errors.length && steps.length ? 0.75 : errors.length ? 0.55 : 0.2;
    return {
      analysisType: "deterministic",
      title: title || `${fileName} 日志异常`,
      pri: 3,
      severity: 3,
      summary: firstError ? `日志识别到异常：${message(firstError.text)}` : "日志中未识别到明确异常。",
      steps: steps.length ? steps : ["日志未记录可复现动作"],
      actualResult: firstError ? message(firstError.text) : "日志中未识别到明确的实际异常结果",
      expectedResult: "系统应正常完成对应操作且不出现异常。该字段需要人工确认。",
      suspectedCause: firstError ? "需要结合异常堆栈和业务上下文进一步确认。" : "日志证据不足，暂时无法判断。",
      confidence,
      applicationAttribution: { observedPids: [], probability: 0,
        reason: "确定性规则分析不能可靠判断异常是否由指定应用导致。", evidence: [], competingCauses: [] },
      routing: { action: "notify_dingtalk", threshold: 0.9,
        reason: "没有经过 AI 归因或缺少指定应用证据，不能自动提单。" },
      evidence: errorEvidence,
      warnings,
      lineCount: rawLines.length,
      redacted,
      truncated,
    };
  }
}

export function logSha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
