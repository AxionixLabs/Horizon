import type { ReportBug, ReportContentFields, ReportContentInput, ReportVersionContent, TestReport } from "./types.js";
import { reportDate } from "./view/shared.js";
import { REPORT_REQUIREMENT_HEADERS, reportLifecycle, reportRegressionText, reportRequirementTableRows, reportStatusLabel, reportTaskDisplayLabel, reportTaskTypeLabel, sortedReportBugs } from "./presentation.js";
import { groupReportCompatibility, compatibilityTable } from "./compatibility.js";
import { platformLabel } from "../release-testing/catalog.js";
import { reportRequirementVersionText } from "./view/shared.js";

export class ReportContentValidationError extends Error {}

export function editableReportContent(report: TestReport): ReportContentFields {
  return { reportTitle: report.model.document.reportTitle, conclusion: report.model.conclusion.reviewText,
    risks: [...report.model.risks], versionContents: report.model.versionContents.map(item => ({ title: item.title })),
    regressionScopeText: reportRegressionText(report.model), bugIds: report.model.bugs.map(bug => bug.id) };
}

/** Keep the generated source available so an accidentally excluded BUG can be restored. */
export function reportSourceBugs(report: TestReport) {
  return report.contentHistory?.[0]?.previousModel.bugs ?? report.model.bugs;
}

export function parseReportContent(input: unknown): ReportContentInput {
  const fail = (message: string): never => { throw new ReportContentValidationError(message); };
  const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail("报告正文格式无效");
  const text = (value: unknown, label: string, max: number, required = false) => {
    if (typeof value !== "string" || value.length > max || (required && !value.trim())) fail(`${label}${required ? "不能为空，且" : ""}最多 ${max} 字`);
    return (value as string).trim();
  };
  const value = record(input);
  const keys = ["reportTitle", "conclusion", "risks", "versionContents", "regressionScopeText", "bugIds", "expectedRevision"];
  if (Object.keys(value).some(key => !keys.includes(key))) fail("报告正文包含不支持的字段");
  if (!Number.isSafeInteger(value.expectedRevision) || Number(value.expectedRevision) < 0) fail("请提供当前报告版本");
  if (!Array.isArray(value.risks) || value.risks.length > 100) fail("风险说明最多 100 项");
  if (!Array.isArray(value.versionContents) || value.versionContents.length > 100) fail("版本内容最多 100 项");
  if (!Array.isArray(value.bugIds) || value.bugIds.length > 10000 || value.bugIds.some(id => !Number.isSafeInteger(id) || id < 1)
    || new Set(value.bugIds).size !== value.bugIds.length) fail("遗留缺陷选择无效");
  return { expectedRevision: value.expectedRevision as number,
    reportTitle: text(value.reportTitle, "报告标题", 300, true), conclusion: text(value.conclusion, "测试结论", 10000, true),
    risks: (value.risks as unknown[]).map(item => text(item, "风险说明", 2000, true)),
    versionContents: (value.versionContents as unknown[]).map(item => { const row = record(item);
      if (Object.keys(row).some(key => key !== "title")) fail("版本内容包含不支持的字段");
      return { title: text(row.title, "版本内容", 10000, true) }; }),
    regressionScopeText: text(value.regressionScopeText, "通用回归范围", 50000), bugIds: value.bugIds as number[] };
}

/** A report field is content, while its renderer decides the layout. */
export interface ReportContentField {
  label: string;
  value: string;
}

export interface ReportTableColumn {
  key: string;
  label: string;
}

export interface ReportContentCell {
  text: string;
  link?: string;
}

export interface ReportContentTable {
  columns: ReportTableColumn[];
  rows: Array<Record<string, ReportContentCell>>;
  empty: string;
  /** Only long tables that may continue onto another page repeat their header. */
  repeatHeader?: boolean;
  /** Optional fixed widths for editable document renderers such as DOCX. */
  widths?: number[];
}

export type ReportDocumentBlock =
  | { kind: "paragraph"; text: string; style?: "body" | "meta" | "lead" }
  | { kind: "list"; items: string[]; style?: "body" | "meta" }
  | { kind: "table"; table: ReportContentTable };

export interface ReportDocumentSection {
  key: string;
  title: string;
  detail?: string;
  blocks: ReportDocumentBlock[];
}

export interface ReportDocumentContent {
  title: string;
  documentProperties: {
    subject: string;
    description: string;
    header: string;
  };
  metadataTitle: string;
  metadata: ReportContentTable;
  compactMetadata: ReportContentField[];
  sections: ReportDocumentSection[];
  signing: ReportDocumentSection;
  archiveTitle: string;
  archive: ReportContentTable;
  fingerprint: string;
}

/** Downloaded reports omit the internal correction audit shown in the online report. */
export function reportDownloadSigningSection(content: ReportDocumentContent): ReportDocumentSection {
  const correctionNote = "正文修正与缺陷删除仅对本报告生效，不修改禅道。";
  return {
    ...content.signing,
    blocks: content.signing.blocks.flatMap<ReportDocumentBlock>(block => {
      if (block.kind === "list") return [];
      if (block.kind !== "paragraph") return [block];
      if (block.text === correctionNote) return [];
      return [{ ...block, text: block.text.replace(/　·　正文修正 \d+ 次$/, "") }];
    }),
  };
}

export interface ReportContent {
  metadata: ReportContentField[];
  compactMetadata: ReportContentField[];
  people: ReportContentField[];
  conclusion: {
    status: string;
    unresolvedBugCount: number;
    reviewText: string;
    gateReasons: string[];
  };
  risks: string[];
  versionContents: ReportVersionContent[];
  regressionScopeText: string;
  bugs: ReportBug[];
  bugTable: ReportContentTable;
  dataQualityWarnings: string[];
  archive: ReportContentField[];
}

/**
 * The frozen report is the only source for exported content. HTML, DOCX and
 * Markdown may choose different typography and layout, but they must consume
 * the same projection and never rebuild report fields independently.
 */
export function reportContent(report: TestReport): ReportContent {
  const model = report.model;
  const doc = model.document;
  const people: ReportContentField[] = [
    { label: "测试主责", value: doc.owner },
    { label: "测试支撑", value: doc.testSupports.join("、") || "未配置" },
    { label: "相关人员", value: doc.developers.join("、") || "未配置" },
    { label: "生成时间 · 北京时间", value: reportDate(report.generatedAt) },
  ];
  const metadata: ReportContentField[] = [
    { label: "项目集", value: doc.projectName },
    { label: "任务", value: reportTaskDisplayLabel(model) },
    { label: "任务类型", value: reportTaskTypeLabel(model) },
    ...((model.requirements?.length ?? 0) > 1 ? [{ label: "关联需求", value: `${model.requirements!.length} 个` }] : []),
    { label: "提测版本", value: reportRequirementVersionText(report) },
    { label: "签发状态", value: reportLifecycle(report).label },
    ...people,
  ];
  const compactMetadata: ReportContentField[] = [
    { label: "任务类型", value: reportTaskTypeLabel(model) },
    { label: "关联需求", value: model.requirements?.map(task => task.title).join("、") || doc.taskTitle },
    { label: "测试主责", value: doc.owner },
    { label: "生成时间", value: reportDate(report.generatedAt) },
  ];
  return {
    metadata,
    compactMetadata,
    people,
    conclusion: {
      status: reportLifecycle(report).label,
      unresolvedBugCount: model.conclusion.unresolvedBugCount,
      reviewText: model.conclusion.reviewText || "尚未填写测试结论",
      gateReasons: [...model.conclusion.gateReasons],
    },
    risks: model.risks.length ? [...model.risks] : ["未提供风险评估"],
    versionContents: [...model.versionContents],
    regressionScopeText: model.regressionScopeText,
    bugs: [...model.bugs],
    bugTable: {
      columns: [
        { key: "id", label: "编号" },
        { key: "title", label: "问题描述" },
        { key: "priority", label: "优先级" },
        { key: "owner", label: "负责人" },
        { key: "status", label: "状态" },
      ],
      rows: sortedReportBugs(model.bugs).map(bug => ({
        id: { text: `#${bug.id}`, ...(bug.url ? { link: bug.url } : {}) },
        title: { text: bug.title },
        priority: { text: [1, 2, 3, 4].includes(bug.priority) ? `P${bug.priority}` : "未分级" },
        owner: { text: bug.owner || "未分配" },
        status: { text: reportStatusLabel(bug.status) },
      })),
      empty: "无遗留缺陷",
      repeatHeader: true,
    },
    dataQualityWarnings: [...model.dataQualityWarnings],
    archive: [
      { label: "报告编号", value: report.id },
      { label: "规则集", value: `${report.ruleSetId} · v${doc.ruleSetVersion}` },
      { label: "模板", value: report.templateId },
    ],
  };
}

function table(columns: ReportTableColumn[], rows: Array<Record<string, ReportContentCell>>, empty: string, repeatHeader = false, widths?: number[]): ReportContentTable {
  return { columns, rows, empty, ...(repeatHeader ? { repeatHeader: true } : {}), ...(widths ? { widths } : {}) };
}

function section(key: string, title: string, blocks: ReportDocumentBlock[], detail?: string): ReportDocumentSection {
  return { key, title, ...(detail ? { detail } : {}), blocks };
}

/** Canonical report document tree consumed by HTML, DOCX and Markdown. */
export function reportDocumentContent(report: TestReport): ReportDocumentContent {
  const model = report.model, content = reportContent(report), doc = model.document;
  const metadataColumns = [{ key: "label", label: "字段" }, { key: "value", label: "内容" }];
  const metadataRows = content.metadata.map(field => ({ label: { text: field.label }, value: { text: field.value } }));
  const requirementTable = table(REPORT_REQUIREMENT_HEADERS.map((label, index) => ({ key: ["requirement", "owner", "platform", "progress"][index]!, label })), reportRequirementTableRows(model).map(({ task, platform }) => ({
    requirement: { text: `${task.title}\n${task.testType}`, link: `/management?task=${encodeURIComponent(task.candidateId)}#tasks` },
    owner: { text: task.owner },
    platform: { text: `${platformLabel(platform.platform)} · ${platform.version || "未填写版本"}` },
    progress: { text: platform.status === "completed" ? "内测已完成" : reportStatusLabel(platform.status) },
  })), "无关联需求", false, [3500, 1500, 2500, 2100]);
  const versionTable = table([{ key: "title", label: "版本内容" }, { key: "source", label: "来源" }], content.versionContents.map(item => ({ title: { text: item.title }, source: { text: item.source === "requirements" ? "需求说明" : "人工补充" } })), "无版本内容");
  const versionBlocks: ReportDocumentBlock[] = [
    ...(requirementTable.rows.length ? [{ kind: "paragraph" as const, text: "关联需求与提测范围", style: "meta" as const }, { kind: "table" as const, table: requirementTable }] : []),
    ...(content.versionContents.length ? [{ kind: "paragraph" as const, text: "版本变更内容", style: "meta" as const }, { kind: "table" as const, table: versionTable }] : []),
    ...(model.requirementAttachments?.length ? [{ kind: "table" as const, table: table([{ key: "file", label: "需求附件" }, { key: "size", label: "大小" }], model.requirementAttachments.map(file => ({ file: { text: file.taskTitle ? `${file.taskTitle} · ${file.fileName}` : file.fileName }, size: { text: `${Math.ceil(file.size / 1024)} KB` } })), "无需求附件") }] : []),
  ];
  const bugs = table(content.bugTable.columns, content.bugTable.rows, content.bugTable.empty, true);
  const compatibilityGroups = groupReportCompatibility(model);
  const compatibilityBlocks = compatibilityGroups.flatMap(group => {
    const compatibility = compatibilityTable(group);
    const columns = compatibility.headers.map((label, index) => ({ key: `column${index}`, label }));
    const rows = compatibility.rows.map(row => Object.fromEntries(row.map((value, index) => [`column${index}`, { text: value }])) as Record<string, ReportContentCell>);
    return [
      { kind: "paragraph" as const, text: `${group.label}　·　${compatibility.summary}`, style: "meta" as const },
      { kind: "table" as const, table: table(columns, rows, compatibility.empty, false, compatibility.headers.length === 3 ? [3500, 3000, 2600] : [3200, 5900]) },
    ];
  });
  const sections: ReportDocumentSection[] = [
    section("conclusion", "测试结论", [
      { kind: "paragraph", text: `${content.conclusion.status}　·　${content.conclusion.unresolvedBugCount} 项未解决缺陷`, style: "lead" },
      { kind: "paragraph", text: content.conclusion.reviewText },
      ...(content.conclusion.gateReasons.length ? [{ kind: "list" as const, items: content.conclusion.gateReasons.map(reason => `待确认　${reason}`), style: "meta" as const }] : []),
    ]),
    section("risk", "风险及预警", [{ kind: "list", items: content.risks }]),
    ...(versionBlocks.length ? [section("version", "本次版本内容", versionBlocks)] : []),
    ...(content.regressionScopeText.trim() ? [section("scope", "通用回归测试范围", [{ kind: "paragraph", text: content.regressionScopeText }])] : []),
    ...(compatibilityGroups.length ? [section("compatibility", "兼容性与适配", compatibilityBlocks)] : []),
    section("bugs", "遗留缺陷", [{ kind: "table", table: bugs }], `${content.bugs.length} 项未解决`),
    ...(content.dataQualityWarnings.length ? [section("warnings", "数据范围与校验说明", [{ kind: "list", items: content.dataQualityWarnings }])] : []),
  ];
  const signingBlocks: ReportDocumentBlock[] = [
    { kind: "paragraph", text: `${reportLifecycle(report).label}　·　报告版本 ${report.version ?? "未签发"}　·　正文修正 ${report.contentHistory?.length ?? 0} 次` },
    { kind: "paragraph", text: report.signatures?.at(-1)?.signature ? `Ed25519 数字签名　·　密钥 ${report.signatures.at(-1)?.keyId ?? "未知"}` : "内容指纹不等同于签名验真：当前未生成数字签名", style: "meta" },
    ...(report.invalidReason ? [{ kind: "paragraph" as const, text: `${reportLifecycle(report).notice}；${report.invalidReason}`, style: "meta" as const }] : []),
    ...(report.returnReview ? [{ kind: "paragraph" as const, text: `打回原因　${report.returnReview.reason}` }, { kind: "paragraph" as const, text: `${report.returnReview.displayName} · ${reportDate(report.returnReview.returnedAt)}`, style: "meta" as const }] : []),
    ...(report.signatures?.length ? [{ kind: "table" as const, table: table([{ key: "signer", label: "签发人" }, { key: "at", label: "签发时间 北京时间" }], report.signatures.map(signature => ({ signer: { text: signature.displayName }, at: { text: reportDate(signature.signedAt) } })), "无签发记录") }] : []),
    ...(report.contentHistory?.length ? [{ kind: "list" as const, items: report.contentHistory.map(change => `正文修正 ${change.revision}　${change.fields.join("、")}（${change.displayName} · ${reportDate(change.editedAt)}）${change.removedBugIds.length ? `；删除缺陷：${change.removedBugIds.map(id => `#${id}`).join("、")}` : ""}`) }] : []),
    { kind: "paragraph", text: "正文修正与缺陷删除仅对本报告生效，不修改禅道。", style: "meta" },
  ];
  return {
    title: doc.reportTitle,
    documentProperties: {
      subject: reportTaskDisplayLabel(model),
      description: `${doc.reportTitle} · ${reportLifecycle(report).label}`,
      header: `${doc.projectName}\t${doc.reportTitle}`,
    },
    metadataTitle: "报告信息",
    metadata: table(metadataColumns, metadataRows, "无报告信息"),
    compactMetadata: content.compactMetadata,
    sections,
    signing: section("signing", "报告签发", signingBlocks),
    archiveTitle: "报告归档",
    archive: table([{ key: "label", label: "归档字段" }, { key: "value", label: "记录" }], content.archive.map(field => ({ label: { text: field.label }, value: { text: field.value } })), "无归档信息"),
    fingerprint: report.fingerprint,
  };
}
