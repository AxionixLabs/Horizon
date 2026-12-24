import { defaultIrisPrompts, irisAnalysisInstructions, type IrisPrompts } from "../ai-settings/iris-prompts.js";
import { createHash } from "node:crypto";
import { promptAssignee } from "./prompt-assignee.js";
import type { AiTextRequest, AiTextResult } from "../ai/types.js";
import { sanitizeLogContent, type LogAnalysisContext, type LogAnalyzer } from "./log-analysis.js";
import type { LogAnalysisDraft, LogAnalysisEvidence } from "./types.js";

const MAX_SELECTED_LINES = 600;
const MAX_EVIDENCE = 12;
interface ApplicationIdentity {
  packageName?: string;
  observedPids: number[];
  defectTime?: string;


}


interface OperationEvidence extends LogAnalysisEvidence {
  step: string;
}

const MISSING_STEPS = "日志未记录可复现动作";

export class InvalidAiLogAnalysis extends Error {
  constructor(readonly field: string, readonly reason: "invalid_json" | "schema_validation" = "schema_validation") {
    super(`Invalid AI log analysis field: ${field}`);
  }
}

type Generate = (request: AiTextRequest, signal?: AbortSignal) => Promise<AiTextResult>;
export type AnalysisSettings = (product?: string) => Promise<{ prompt?: string; instructions?: IrisPrompts;
  generate: Generate; manualGenerate?: Generate } | undefined>;

export interface AiLogAnalysisDiagnostic {
  event: "zentao-bugs-events.ai-output-invalid";
  submissionId?: string;
  submissionSource: LogAnalysisContext["submissionSource"];
  field: string;
  reason: InvalidAiLogAnalysis["reason"];
  responseId: string;
  model: string;
  apiStyle: AiTextResult["apiStyle"];
  outputCharacters: number;
  outputSha256: string;
  outputPreview: string;
  outputTruncated: boolean;
  usage?: AiTextResult["usage"];
}

type DiagnosticSink = (diagnostic: AiLogAnalysisDiagnostic) => void;

function outputDiagnostic(result: AiTextResult): Pick<AiLogAnalysisDiagnostic,
  "outputCharacters" | "outputSha256" | "outputPreview" | "outputTruncated"> {
  const sanitized = sanitizeLogContent(result.text).content
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  const characters = Array.from(sanitized);
  const maximumPreviewCharacters = 1_600;
  const half = maximumPreviewCharacters / 2;
  const truncated = characters.length > maximumPreviewCharacters;
  const preview = truncated
    ? `${characters.slice(0, half).join("")}\n...[truncated]...\n${characters.slice(-half).join("")}`
    : characters.join("");
  return {
    outputCharacters: characters.length,
    outputSha256: createHash("sha256").update(sanitized, "utf8").digest("hex"),
    outputPreview: preview,
    outputTruncated: truncated,
  };
}

function bounded(value: string, maximum: number): string {
  const characters = Array.from(value.trim());
  if (!characters.length || characters.length > maximum) throw new InvalidAiLogAnalysis("text");
  return characters.join("");
}

function text(value: unknown, field: string, maximum: number): string {
  if (typeof value !== "string") throw new InvalidAiLogAnalysis(field);
  try { return bounded(value, maximum); }
  catch { throw new InvalidAiLogAnalysis(field); }
}

function textList(value: unknown, field: string, maximumItems: number, maximumLength: number): string[] {
  if (!Array.isArray(value) || !value.length || value.length > maximumItems) throw new InvalidAiLogAnalysis(field);
  return value.map(item => text(item, field, maximumLength));
}

function optionalTextList(value: unknown, field: string, maximumItems: number, maximumLength: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maximumItems) throw new InvalidAiLogAnalysis(field);
  return value.map(item => text(item, field, maximumLength));
}

function optionalText(value: unknown, field: string, maximumLength: number): string | undefined {
  if (typeof value !== "string") throw new InvalidAiLogAnalysis(field);
  const normalized = value.trim();
  if (Array.from(normalized).length > maximumLength) throw new InvalidAiLogAnalysis(field);
  return normalized || undefined;
}

function ticketTitle(title: string, context: LogAnalysisContext): string {
  const tags = /^(?:(?:【[^】]+】|\[[^\]]+\])\s*)+/u.exec(title)?.[0] ?? "";
  const body = title.slice(tags.length);
  const names = [context.projectName, context.prompt?.targetApplication]
    .map(name => name?.trim() ?? "").filter(Boolean).sort((a, b) => b.length - a.length);
  for (const name of names) {
    if (body.slice(0, name.length).toLowerCase() !== name.toLowerCase()) continue;
    const tail = body.slice(name.length);
    // Keep longer identifiers (StudioX) and references inside the description.
    if (/^[a-z0-9_]/i.test(tail)) continue;
    const description = tail.replace(/^[\s:：|｜—-]+/u, "");
    if (description) return tags.trimEnd() + description;
  }
  return title;
}

// Only consume standalone headings or heading punctuation, never words in a sentence.
function fieldHeading(label: string): RegExp {
  return new RegExp("^(?:【" + label + "】|\\[" + label + "\\]|" + label + "(?=\\s*[:：]|$))\\s*[:：]?\\s*", "u");
}

const stepHeading = fieldHeading("操作步骤");
const actualHeading = fieldHeading("实际结果");
const expectedHeading = fieldHeading("(?:预期|期望)结果");

function expectedResult(value: unknown): string {
  const result = text(value, "expectedResult", 800).split(/\r?\n/)
    .map(line => line.trim().replace(expectedHeading, "")).filter(Boolean).join("\n");
  return !result || /^需要人工补充(?:预期|期望)结果[。.]?$/.test(result) ? "需要人工补充。" : result;
}

function unnumberedStep(value: string): string {
  let normalized = value.trim();
  const prefix = /^\s*(?:(?:步骤\s*)?(?:\d{1,2}|[一二三四五六七八九十]+)\s*[.、:：)）-]|[（(]\s*(?:\d{1,2}|[一二三四五六七八九十]+)\s*[)）])\s*/u;
  while (prefix.test(normalized) || stepHeading.test(normalized)) {
    normalized = normalized.replace(stepHeading, "").replace(prefix, "").trim();
  }
  return normalized;
}

function numberedActualResult(value: unknown, stepCount: number): string {
  const normalized = text(value, "actualResult", 800);
  const fallbackStep = Math.max(1, stepCount);
  const result = normalized.split(/\r?\n/).map(line => line.trim().replace(actualHeading, "")).filter(Boolean).map(trimmed => {
    const match = /^(?:步骤\s*)?(\d{1,2})\s*[.、:：)）-]\s*(.+)$/u.exec(trimmed)
      ?? /^[（(]\s*(\d{1,2})\s*[)）]\s*(.+)$/u.exec(trimmed);
    if (!match) return `${fallbackStep}. ${trimmed}`;
    const requestedStep = Number(match[1]);
    const referencedStep = requestedStep >= 1 && requestedStep <= stepCount ? requestedStep : fallbackStep;
    const content = match[2]!.trim().replace(actualHeading, "");
    return content ? `${referencedStep}. ${content}` : "";
  }).filter(Boolean).join("\n");
  if (!result) throw new InvalidAiLogAnalysis("actualResult");
  return result;
}

function probability(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new InvalidAiLogAnalysis(field);
  }
  return value;
}

function priority(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 4) {
    throw new InvalidAiLogAnalysis("pri");
  }
  return Number(value);
}

function promptPriority(value: string | undefined): number {
  if (!value) return 3;
  const priorities = new Set<number>();
  const patterns = [
    /(?:优先级|优先度|priority)\s*(?:设置为|设为|定为|为|是|[:：=])?\s*[Pp]?\s*([1-4])(?!\d)/giu,
    /(?:^|[^\p{L}\p{N}])[Pp]([1-4])(?=$|[^\p{L}\p{N}])/giu,
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) priorities.add(Number(match[1]));
  }
  return priorities.size === 1 ? [...priorities][0]! : 3;
}

function applicationIdentity(lines: readonly string[]): ApplicationIdentity {
  let packageName: string | undefined;
  let defectTimeValue: string | undefined;
  const observedPids = new Set<number>();
  for (const line of lines.slice(0, 40)) {
    const application = /^# Application:.*\(([A-Za-z][A-Za-z0-9_.]+)\)\s*$/.exec(line);
    if (application?.[1]) packageName = application[1];
    const pids = /^# Observed PIDs:\s*(.+)$/.exec(line);
    if (pids?.[1]) {
      for (const value of pids[1].split(/[,\s]+/)) {
        const pid = Number(value);
        if (Number.isSafeInteger(pid) && pid > 0) observedPids.add(pid);
      }
    }
    const defect = /^# Defect position:\s*(.+)$/.exec(line);
    if (defect?.[1]) defectTimeValue = defect[1].trim();
  }
  return { ...(packageName ? { packageName } : {}), observedPids: [...observedPids],
    ...(defectTimeValue ? { defectTime: defectTimeValue } : {}) };
}

function isApplicationLine(line: string, identity: ApplicationIdentity): boolean {
  if (line.startsWith("#")) return false;
  const logcat = /^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}\s+(\d+)\s+\d+\s/.exec(line);
  if (identity.observedPids.length && logcat?.[1]) return identity.observedPids.includes(Number(logcat[1]));
  return Boolean(identity.packageName && line.includes(identity.packageName));
}

function evidence(value: unknown, field: string, lines: readonly string[], selected: ReadonlySet<number>): LogAnalysisEvidence[] {
  if (!Array.isArray(value) || value.length > MAX_EVIDENCE) throw new InvalidAiLogAnalysis(field);
  const result: LogAnalysisEvidence[] = [];
  const used = new Set<number>();
  for (const item of value) {
    const prefixed = typeof item === "string" ? /^L(\d+)$/.exec(item) : undefined;
    const normalized = prefixed?.[1] === undefined ? item : Number(prefixed[1]);
    if (!Number.isSafeInteger(normalized) || Number(normalized) < 1 || Number(normalized) > lines.length
      || !selected.has(Number(normalized))) {
      throw new InvalidAiLogAnalysis(field);
    }
    const line = Number(normalized);
    if (used.has(line)) continue;
    used.add(line);
    result.push({ line, text: Array.from(lines[line - 1]!.trim()).slice(0, 240).join("") });
  }
  return result;
}

function parseJson(text: string): Record<string, unknown> {
  const normalized = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const value: unknown = JSON.parse(normalized);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidAiLogAnalysis("body");
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof InvalidAiLogAnalysis) throw error;
    throw new InvalidAiLogAnalysis("body", "invalid_json");
  }
}

function componentName(value: string): string {
  const name = value.split(".").at(-1)?.split("$")[0] ?? value;
  const normalized = name.replace(/(?:Activity|Fragment|View|Controller)$/i, "");
  const labels: ReadonlyArray<readonly [RegExp, string]> = [
    [/device.*detail|detail.*device/i, "设备详情"],
    [/setting|preference/i, "设置"],
    [/camera|capture|shoot/i, "拍摄"],
    [/profile|mine|usercenter|account/i, "我的"],
    [/home|main/i, "首页"],
    [/login|signin/i, "登录"],
    [/register|signup/i, "注册"],
    [/search/i, "搜索"],
    [/preview/i, "预览"],
    [/detail/i, "详情"],
    [/list/i, "列表"],
  ];
  return labels.find(([pattern]) => pattern.test(normalized))?.[1] ?? "下一";
}

function clickTargetName(value: string): string {
  const labels: ReadonlyArray<readonly [RegExp, string]> = [
    [/back|navigateup|返回/i, "页面的返回键"],
    [/capture|shoot|shutter|拍摄/i, "拍摄按钮"],
    [/save|保存/i, "保存按钮"],
    [/confirm|submit|\bok\b|确认|确定|提交/i, "确认按钮"],
    [/cancel|取消/i, "取消按钮"],
    [/delete|remove|删除/i, "删除按钮"],
    [/add|create|新增|添加/i, "新增按钮"],
    [/search|搜索/i, "搜索按钮"],
    [/connect|连接/i, "连接按钮"],
    [/refresh|reload|刷新/i, "刷新按钮"],
  ];
  return labels.find(([pattern]) => pattern.test(value))?.[1] ?? "页面上的对应按钮";
}

function operationStep(line: string): string | undefined {
  const activity = /\bSTART\b.*?\bcmp=[A-Za-z0-9_.]+\/([A-Za-z0-9_.$]+)/i.exec(line)
    ?? /\bDisplayed\s+[A-Za-z0-9_.]+\/([A-Za-z0-9_.$]+)/i.exec(line);
  if (activity?.[1]) return `进入${componentName(activity[1])}页面`;
  const resumed = /\b([A-Za-z][A-Za-z0-9_.$]*(?:Activity|Fragment))\b.*\bonResume\b/i.exec(line)
    ?? /\bonResume\b.*\b([A-Za-z][A-Za-z0-9_.$]*(?:Activity|Fragment))\b/i.exec(line);
  if (resumed?.[1]) return `进入${componentName(resumed[1])}页面`;
  if (/Fragment visibility changes/i.test(line)) {
    const visible = [...line.matchAll(/\b([A-Za-z][A-Za-z0-9_.$]*Fragment)=true\b/g)].map(match => match[1]!);
    if (visible.length === 1) return `切换到${componentName(visible[0]!)}页面`;
  }
  const navigation = /\b(?:navigate|navigation)\b.*?\b(?:to|destination|route)\b\s*[:=]?\s*([A-Za-z0-9_.$/-]{2,100})/i.exec(line);
  if (navigation?.[1]) return `进入${componentName(navigation[1])}页面`;
  const click = /\b(?:onClick|clicked|click|tap|tapped)\b\s*(?:[:=]|->|-)?\s*([^,;\r\n]{1,100})/i.exec(line);
  if (click) {
    const target = click[1]?.replace(/^[\s:[\](){}]+|[\s:[\](){}]+$/g, "").trim();
    return target ? `点击${clickTargetName(target)}` : "点击页面上的对应按钮";
  }
  return undefined;
}

function operationEvidence(lines: readonly string[], selected: ReadonlySet<number>): OperationEvidence[] {
  const result: OperationEvidence[] = [];
  const steps = new Set<string>();
  for (const lineNumber of [...selected].sort((a, b) => a - b)) {
    const step = operationStep(lines[lineNumber - 1]!);
    if (!step || steps.has(step)) continue;
    steps.add(step);
    result.push({ line: lineNumber, text: Array.from(lines[lineNumber - 1]!.trim()).slice(0, 240).join(""), step });
    if (result.length >= 8) break;
  }
  return result;
}

function parseModelOutput(result: AiTextResult, lines: readonly string[], selected: ReadonlySet<number>, identity: ApplicationIdentity,
  operations: readonly OperationEvidence[], redacted: boolean, truncated: boolean,
  requireAssignedTo: boolean, context: LogAnalysisContext): LogAnalysisDraft {
  const promptContent = context.prompt?.content;
  const value = parseJson(result.text);
  const allowed = new Set(["title", "pri", "severity", "summary", "steps", "actualResult", "expectedResult", "suspectedCause", "confidence",
    "evidenceLineNumbers", "applicationProbability", "applicationAttributionReason", "attributionEvidenceLineNumbers",
    "competingCauses", "warnings", "assignedTo"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new InvalidAiLogAnalysis("body");
  const confidence = probability(value.confidence, "confidence");
  priority(value.pri);
  priority(value.severity);
  const pri = context.ticketTemplate?.pri ?? promptPriority(promptContent);
  const manualReview = !requireAssignedTo;
  const applicationProbability = probability(value.applicationProbability, "applicationProbability");
  const analysisEvidence = evidence(value.evidenceLineNumbers, "evidenceLineNumbers", lines, selected);
  const missingManualAttributionEvidence = manualReview && value.attributionEvidenceLineNumbers === undefined;
  const attributionEvidence = evidence(missingManualAttributionEvidence ? [] : value.attributionEvidenceLineNumbers,
    "attributionEvidenceLineNumbers", lines, selected);
  const directTicket = manualReview || applicationProbability >= 0.9;
  const suggestion = optionalText(value.assignedTo, "assignedTo", 100);
  const assignedTo = context.assignedTo ?? (context.ticketTemplate
    ? context.ticketTemplate.assignedTo || undefined : promptAssignee(promptContent ?? "", suggestion));
  const warnings = optionalTextList(value.warnings, "warnings", 8, 300);
  if (missingManualAttributionEvidence) {
    warnings.push("模型未返回应用归因证据行号，人工提单已按空数组处理。");
  }
  if (truncated) warnings.push("日志过长，AI 仅分析了围绕缺陷时间和异常信号筛选的摘录。");
  let steps = textList(value.steps, "steps", 8, 300)
    .map(unnumberedStep)
    .filter(Boolean)
    .filter(step => step !== MISSING_STEPS && !/日志.*(?:未记录|无法还原).*(?:操作|步骤)/.test(step));
  if (!steps.length) {
    steps = operations.length ? operations.map(operation => operation.step) : [MISSING_STEPS];
    if (operations.length) warnings.push("模型未输出具体步骤，已根据页面流转和交互日志补全操作步骤。");
  }
  const mergedEvidence = [...analysisEvidence];
  for (const operation of operations) {
    if (mergedEvidence.some(item => item.line === operation.line)) continue;
    mergedEvidence.push({ line: operation.line, text: operation.text });
    if (mergedEvidence.length >= MAX_EVIDENCE) break;
  }
  const rawTitle = text(value.title, "title", 80);
  const prefix = context.ticketTemplate?.titlePrefix;
  let title = ticketTitle(rawTitle, context);
  if (prefix !== undefined) {
    const bare = title.replace(/^(?:(?:【[^】]+】|\[[^\]]+\])\s*)+/u, "");
    const description = (bare.startsWith(prefix) ? bare.slice(prefix.length) : bare).trim();
    if (!description) throw new InvalidAiLogAnalysis("title");
    title = Array.from(prefix + description).slice(0, 80).join("");
  }
  return {
    analysisType: "ai",
    title,
    pri,
    severity: 3,
    summary: text(value.summary, "summary", 500),
    steps,
    actualResult: numberedActualResult(value.actualResult, steps.length),
    expectedResult: expectedResult(value.expectedResult),
    suspectedCause: text(value.suspectedCause, "suspectedCause", 800),
    ...(assignedTo ? { assignedTo } : {}),
    confidence,
    applicationAttribution: {
      ...(identity.packageName ? { packageName: identity.packageName } : {}),
      observedPids: identity.observedPids,
      probability: applicationProbability,
      reason: text(value.applicationAttributionReason, "applicationAttributionReason", 500),
      evidence: attributionEvidence,
      competingCauses: optionalTextList(value.competingCauses, "competingCauses", 6, 300),
    },
    routing: { action: directTicket ? "create_bug" : "notify_dingtalk", threshold: 0.9,
      reason: manualReview ? "人工筛选提交，跳过应用归因率检查并直接提单。"
        : directTicket ? "指定应用归因概率达到 90%，允许直接提单。"
          : "指定应用归因概率低于 90%，需要发送钉钉消息由人工确认。" },
    evidence: mergedEvidence,
    warnings,
    lineCount: lines.length,
    redacted,
    truncated,
    model: { name: result.model, apiStyle: result.apiStyle, ...(result.usage ? { usage: result.usage } : {}) },
  };
}

function wallClockTime(value: string): number | undefined {
  const match = /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(value);
  if (!match) return undefined;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]),
    Math.floor(Number(match[6])), Math.round((Number(match[6]) % 1) * 1000));
}

function defectTime(lines: readonly string[], provided?: string): number | undefined {
  if (provided) return wallClockTime(provided);
  for (const line of lines.slice(0, 40)) {
    const match = /# Defect position:.*\((\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)\)/.exec(line);
    if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]),
      Math.floor(Number(match[6])), Math.round((Number(match[6]) % 1) * 1000));
  }
  return undefined;
}

function lineTime(line: string, year: number): number | undefined {
  const match = /^(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})\b/.exec(line);
  if (!match) return undefined;
  return Date.UTC(year, Number(match[1]) - 1, Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
}

function selectLines(lines: readonly string[], identity: ApplicationIdentity,
  maximumCharacters: number): { selected: Set<number>; excerpt: string; truncated: boolean } {
  const target = defectTime(lines, identity.defectTime);
  const year = target ? new Date(target).getUTCFullYear() : new Date().getUTCFullYear();
  const scores = new Map<number, number>();
  const score = (index: number, value: number) => {
    if (index >= 0 && index < lines.length && lines[index]!.trim()) scores.set(index, Math.max(scores.get(index) ?? 0, value));
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (index < 40 && line.startsWith("#")) score(index, 2_000 - index);
    if (/\b(?:FATAL EXCEPTION|AndroidRuntime|ANR in|Caused by:|Exception|Error|crash)\b/i.test(line)) score(index, 1_800);
    if (/\sE\s/.test(line)) score(index, 1_500);
    if (/\sW\s/.test(line)) score(index, 1_200);
    if (isApplicationLine(line, identity)) score(index, 1_650);
    if (/(?:NO_INPUT_CHANNEL|not responding|force finishing|has died|signal \d+|tombstone)/i.test(line)) score(index, 1_700);
    if (/\b(?:onClick|clicked|click|tap|tapped|navigate|navigation|onResume|Displayed)\b|\bSTART\b.*\bcmp=|Fragment visibility changes/i.test(line)) {
      score(index, 1_750);
    }
    const timestamp = lineTime(line, year);
    if (target !== undefined && timestamp !== undefined) {
      const distance = Math.abs(timestamp - target);
      if (distance <= 2_000) score(index, 1_600 - Math.floor(distance / 10));
      else if (distance <= 8_000) score(index, 900 - Math.floor(distance / 20));
    }
  }
  for (const [index, value] of [...scores]) {
    score(index - 1, value - 300);
    score(index + 1, value - 300);
  }
  const selected = new Set<number>();
  let characters = 0;
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  for (const [index] of ranked) {
    if (selected.size >= MAX_SELECTED_LINES) break;
    const rendered = `L${index + 1}: ${lines[index]}\n`;
    if (characters + rendered.length > maximumCharacters) continue;
    selected.add(index + 1);
    characters += rendered.length;
  }
  const excerpt = [...selected].sort((a, b) => a - b).map(line => `L${line}: ${lines[line - 1]}`).join("\n");
  return { selected, excerpt, truncated: selected.size < lines.filter(line => line.trim()).length };
}

export function projectTemplateTarget(context: LogAnalysisContext): string | undefined {
  if (context.ticketTemplate) return undefined;
  // Legacy manual submissions without a selected project or template use only the global prompt.
  if (context.submissionSource === "manual_review" && !context.projectName && !context.templateName) return undefined;
  return context.prompt?.targetApplication;
}

export class AiLogAnalyzer implements LogAnalyzer {
  constructor(private readonly generate: Generate, private readonly maxInputCharacters = 30_000,
    private readonly maxOutputTokens = 2_048, private readonly diagnosticSink: DiagnosticSink = () => undefined,
    private readonly analysisSettings?: AnalysisSettings) {}

  async prepare(content: string, fileName: string, context: LogAnalysisContext) {
    const sanitized = sanitizeLogContent(content);
    const lines = sanitized.content ? sanitized.content.replace(/\r\n?/g, "\n").split("\n") : [];
    const identity = applicationIdentity(lines);
    const redacted = sanitized.redacted || /\[(?:REDACTED|EMAIL)\]/.test(sanitized.content);
    const oneClick = context.submissionSource === "ai_one_click";
    const referenceImages = context.referenceImages;
    const referenceImageWarnings = context.referenceImageWarnings;
    const template = context.ticketTemplate;
    const project = projectTemplateTarget(context);
    const settings = await this.analysisSettings?.(project);
    const systemPrompt = (settings?.instructions ?? defaultIrisPrompts)[context.submissionSource];
    const instructions = irisAnalysisInstructions(systemPrompt);
    const promptLabel = oneClick ? "首次提单提示词" : "本次人工补充提示词";
    const target = (template || project) && context.prompt?.targetApplication ? `\n目标应用：${context.prompt.targetApplication}` : "";
    const promptInput = context.prompt ? `${target}\n${promptLabel}：\n${context.prompt.content}\n影响版本：trunk\n` : "";
    const userRemarkInput = context.userRemark ? `\n客户端补充备注（必须结合日志和参考图片重新分析）：\n${context.userRemark}\n` : "";
    const assignedToInput = `\n请求指定的禅道指派人：${context.assignedTo ?? "未提供"}\n`;
    const previousInput = context.previousAnalysis
      ? `\n上一轮 AI 分析结果：\n${JSON.stringify(context.previousAnalysis)}\n` : "";
    const referenceImageInput = referenceImages?.length
      ? `\n辅助参考图片（必须结合本次${oneClick ? "首次提单" : "人工补充"}提示词分析）：\n${referenceImages.map((image, index) =>
        `图片${index + 1}：${image.fileName}（reference_image，仅作 UI 分析参考）`).join("\n")}\n` : "";
    const referenceImageWarningInput = referenceImageWarnings?.length
      ? `\n未进入视觉分析的参考图片：\n${referenceImageWarnings.join("\n")}\n` : "";
    const overhead = instructions.length + promptInput.length + userRemarkInput.length + assignedToInput.length + previousInput.length
      + referenceImageInput.length + referenceImageWarningInput.length
      + fileName.length + 500;
    const projectPrompt = template
      ? "\n独立提单模板（标题前缀、优先级、指派人由服务端处理，标题只写描述）：\n适用平台：" + template.platform + "\n" + template.prompt + "\n"
      : project && settings?.prompt ? "\n项目模板（仅补充分析要求，须遵守系统规则和输出格式）：\n" + settings.prompt : "";
    const supplement = overhead + projectPrompt.length + 1000 <= this.maxInputCharacters ? projectPrompt : "";
    if (template && !supplement) throw new InvalidAiLogAnalysis("template");
    const maximumExcerpt = Math.max(1_000, this.maxInputCharacters - overhead - supplement.length);
    const selection = selectLines(lines, identity, maximumExcerpt);
    const input = `文件名：${fileName}\n缺陷时间节点：${identity.defectTime ?? "未提供"}\n指定应用包名：${identity.packageName ?? "未提供"}\n指定应用进程PID：${identity.observedPids.join(",") || "未提供"}${promptInput}${userRemarkInput}${assignedToInput}${previousInput}${referenceImageInput}${referenceImageWarningInput}\n原始行数：${lines.length}\n以下是按原始行号标记的脱敏日志摘录：\n${selection.excerpt}`;
    const images = referenceImages?.map(image => ({ mediaType: image.mediaType,
      contentBase64: image.contentBase64 }));
    const generate = (oneClick ? settings?.generate : settings?.manualGenerate) ?? this.generate;
    const request = { input: supplement ? supplement.trimStart() + "\n" + input : input, instructions,
      maxOutputTokens: this.maxOutputTokens, ...(images?.length ? { images } : {}) };
    return { request, generate, lines, selection, identity, redacted, oneClick, referenceImageWarnings, projectPrompt, supplement };
  }

  async analyze(content: string, fileName: string, context: LogAnalysisContext,
    signal?: AbortSignal): Promise<LogAnalysisDraft> {
    return this.analyzePrepared(await this.prepare(content, fileName, context), context, signal);
  }

  async analyzePrepared(prepared: Awaited<ReturnType<AiLogAnalyzer["prepare"]>>, context: LogAnalysisContext,
    signal?: AbortSignal): Promise<LogAnalysisDraft> {
    const { request, generate, lines, selection, identity, redacted, oneClick, referenceImageWarnings,
      projectPrompt, supplement } = prepared;
    const result = await generate(request, signal);
    let parsed: LogAnalysisDraft;
    try {
      parsed = parseModelOutput(result, lines, selection.selected, identity, operationEvidence(lines, selection.selected),
        redacted, selection.truncated, oneClick, context);
    } catch (error) {
      if (error instanceof InvalidAiLogAnalysis) {
        this.diagnosticSink({ event: "zentao-bugs-events.ai-output-invalid",
          ...(context.submissionId ? { submissionId: context.submissionId } : {}),
          submissionSource: context.submissionSource, field: error.field, reason: error.reason,
          responseId: result.id, model: result.model, apiStyle: result.apiStyle,
          ...outputDiagnostic(result), ...(result.usage ? { usage: result.usage } : {}) });
      }
      throw error;
    }
    const warnings = [...(referenceImageWarnings ?? [])];
    if (projectPrompt && !supplement) warnings.push("输入长度不足，本次分析未使用项目提示词模板。");
    return { ...parsed, projectTemplateApplied: Boolean(supplement), warnings: [...parsed.warnings, ...warnings] };
  }
}
