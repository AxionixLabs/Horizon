import { PLATFORM_BRAND } from "../branding.js";
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, LevelFormat, Packer, PageNumber, Paragraph, Table, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, VerticalAlign, WidthType } from "docx";
import type { IParagraphOptions, IParagraphStyleOptions, IRunOptions, ParagraphChild } from "docx";
import { groupReportCompatibility } from "./compatibility.js";
import { reportStatusLabel, reportRegressionText, sortedReportBugs, reportLifecycle, reportRequirementRows, reportRequirementTableRows, reportTaskTypeLabel, reportVersionLabel, REPORT_REQUIREMENT_HEADERS } from "./presentation.js";
import type { TestReport } from "./types.js";

const pageWidth = 9638;
const font = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei", cs: "Calibri" };
const border = { style: BorderStyle.SINGLE, size: 4, color: "D9D9D9" };
const textStyles = {
  ReportBody: { size: 22, color: "252925" },
  ReportMeta: { size: 19, color: "667068" },
  ReportLead: { size: 28, bold: true, color: "000000" },
  ReportTable: { size: 20, color: "252925" },
  ReportCode: { size: 18, color: "667068", font: { ...font, ascii: "Consolas", hAnsi: "Consolas" } },
} satisfies Record<string, IRunOptions>;
type TextStyle = keyof typeof textStyles;

// Give every run explicit typography as well as a named Word style. Importers
// that omit document defaults must still retain readable Chinese type and hierarchy.
function runs(text: string, options: IRunOptions = {}): TextRun[] {
  const size = options.size ?? 22;
  return text.replaceAll("\r\n", "\n").split("\n").map((line, index) => new TextRun({
    font, size, sizeComplexScript: size, color: "252925", language: { value: "en-US", eastAsia: "zh-CN" },
    ...options, text: line, ...(index ? { break: 1 } : {}),
  }));
}

function paragraph(text: string, style: TextStyle = "ReportBody", options: IParagraphOptions = {}): Paragraph {
  return new Paragraph({ style, widowControl: true, children: runs(text, textStyles[style]), ...options });
}

function prose(text: string, style: TextStyle = "ReportBody"): Paragraph[] {
  return text.replaceAll("\r\n", "\n").split(/\n\s*\n/).map(block => paragraph(block, style));
}

function heading(text: string, subheading = false): Paragraph {
  return new Paragraph({ heading: subheading ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1,
    keepNext: true, widowControl: true, children: runs(text, { size: subheading ? 24 : 32, bold: true, color: "000000" }) });
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(date).replaceAll("/", "-");
}

type Cell = string | { text: string; link?: string; rowSpan?: number };
function table(headers: string[], rows: Cell[][], widths: number[], centered: number[] = []): Table {
  return new Table({
    width: { size: pageWidth, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: [headers, ...rows].map((values, index) => new TableRow({
      tableHeader: index === 0,
      // Long user-authored records may flow across pages instead of leaving a large gap.
      cantSplit: index === 0 || values.every(value => (typeof value === "string" ? value : value.text).length < 500),
      children: values.map((value, column) => {
        const text = typeof value === "string" ? value : value.text;
        const children: ParagraphChild[] = runs(text, { ...textStyles.ReportTable, bold: index === 0, color: index === 0 ? "FFFFFF" : "252925" });
        const link = typeof value === "string" ? undefined : value.link;
        return new TableCell({
          width: { size: widths[column]!, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
          ...(typeof value === "string" || value.rowSpan === undefined ? {} : { rowSpan: value.rowSpan }),
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          shading: { fill: index === 0 ? "303A33" : index % 2 === 0 ? "F3F5F2" : "FFFFFF" },
          children: [new Paragraph({ style: "ReportTable", alignment: centered.includes(column) ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { after: 0, line: 280 }, keepNext: index === 0,
            children: link && /^https?:\/\//i.test(link) ? [new ExternalHyperlink({ link, children })] : children,
          })],
        });
      }),
    })),
  });
}

function information(report: TestReport): Table {
  const doc = report.model.document;
  const names = (values: string[]) => values.join("、") || "未配置";
  const rows = [
    ["项目", doc.projectName, "任务类型", reportTaskTypeLabel(report.model)],
    ...(report.model.release ? [["发布版本", report.model.release.version, "关联需求", `${report.model.release.candidateIds.length} 个`]] : []),
    ["客户端版本", doc.clientVersions.join("\n") || "未提供", "签发状态", reportLifecycle(report).label],
    ["测试主责", doc.owner, "测试支撑", names(doc.testSupports)],
    ["开发人员", names(doc.developers), "生成时间", `${dateLabel(doc.generatedAt)}\n北京时间`],
  ];
  const widths = [1300, 3519, 1300, 3519];
  return new Table({ width: { size: pageWidth, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: rows.map(values => new TableRow({ children: values.map((text, column) => new TableCell({
      width: { size: widths[column]!, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
      margins: { top: 120, bottom: 120, left: 140, right: 140 }, shading: { fill: column % 2 === 0 ? "F3F5F2" : "FFFFFF" },
      children: [paragraph(text, "ReportTable", { spacing: { after: 0, line: 280 }, children: runs(text, { ...textStyles.ReportTable, bold: column % 2 === 0 }) })],
    })) })),
  });
}

function signing(report: TestReport): Array<Paragraph | Table> {
  const records = (report.signatures ?? []).map(signature => [signature.displayName, dateLabel(signature.signedAt)]);
  return [heading("报告签发"),
    paragraph(`${reportLifecycle(report).label}　·　报告版本 ${reportVersionLabel(report)}　·　正文修正 ${report.contentHistory?.length ?? 0} 次`),
    ...(report.invalidReason ? [paragraph(`${reportLifecycle(report).notice}；${report.invalidReason}`, "ReportMeta")] : []),
    ...(records.length ? [table(["签发人", "签发时间 北京时间"], records, [3212, 6426])] : []),
    ...(report.returnReview ? [paragraph(`打回原因　${report.returnReview.reason}`), paragraph(`${report.returnReview.displayName} · ${dateLabel(report.returnReview.returnedAt)}`, "ReportMeta")] : []),
    ...(report.contentHistory ?? []).flatMap(change => [
      paragraph(`正文修正 ${change.revision}　${change.fields.join("、")}`, "ReportBody", { keepNext: true }),
      paragraph(`${change.displayName} · ${dateLabel(change.editedAt)}`, "ReportMeta"),
      ...(change.removedBugIds.length ? [paragraph(`删除缺陷　${change.removedBugIds.map(id => `#${id}`).join("、")}`, "ReportMeta")] : []),
      ...(change.restoredBugIds.length ? [paragraph(`恢复缺陷　${change.restoredBugIds.map(id => `#${id}`).join("、")}`, "ReportMeta")] : []),
    ]),
    paragraph("正文修正与缺陷删除仅对本报告生效，不修改禅道。", "ReportMeta", { spacing: { before: 120, after: 100 } }),
  ];
}

/** Native Word styles, lists, links and tables remain editable in Word and Pages. */
export async function renderTestReportDocx(report: TestReport): Promise<Buffer> {
  const model = report.model, doc = model.document;
  const scope = reportRegressionText(model).trim();
  const compatibilityGroups = groupReportCompatibility(model);
  const compatibilityRows = compatibilityGroups.map(group => {
    const systems = new Map<string, { label: string; versions: string[] }>();
    for (const item of group.systems ?? []) {
      const system = systems.get(item.systemId) ?? { label: item.system, versions: [] };
      system.versions.push(`${item.version}${item.taskTitles?.length ? `（${item.taskTitles.join("、")}）` : ""}`); systems.set(item.systemId, system);
    }
    return [group.label, group.targets.map(target => `${group.targets.length > 1 ? `${target.name}：` : ""}${reportStatusLabel(target.progress)}${target.status === "blocked" ? " · 阻塞" : ""}`).join("\n"),
      [...systems.values()].map(system => `${system.label}　${system.versions.join(" · ")}`).join("\n")];
  });
  const requirementRows = reportRequirementRows(model);
  const requirementMembers = reportRequirementTableRows(model);
  const requirementTableRows: Cell[][] = requirementRows.map((row, index) => {
    const member = requirementMembers[index]!;
    return member.first
      ? [{ text: row[0]!, rowSpan: member.rowSpan }, { text: row[1]!, rowSpan: member.rowSpan }, row[2]!, row[3]!]
      : [row[2]!, row[3]!];
  });
  const children: Array<Paragraph | Table> = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: runs(doc.reportTitle, { size: 52, bold: true, color: "000000" }) }),
    paragraph(doc.taskTitle, "ReportBody", { spacing: { after: 280 }, children: runs(doc.taskTitle, { size: 26, color: "000000" }) }),
    information(report),
    heading("一、测试结论"),
    paragraph(`${reportLifecycle(report).label}　·　${model.conclusion.unresolvedBugCount} 项未解决缺陷`, "ReportLead", { keepNext: true }),
    ...prose(model.conclusion.reviewText),
    ...model.conclusion.gateReasons.map(value => paragraph(`待确认　${value}`, "ReportMeta")),
    heading("二、风险及预警"),
    ...model.risks.map(value => paragraph(value, "ReportBody", { numbering: { reference: "report-risks", level: 0 } })),
    ...(model.risks.length ? [] : [paragraph("未配置风险说明", "ReportMeta")]),
    heading("三、版本内容"),
    ...(model.requirements?.length ? [table(REPORT_REQUIREMENT_HEADERS, requirementTableRows, [3338, 1500, 3000, 1800])] : []),
    ...model.versionContents.flatMap((item, index) => [
      heading(`${index + 1}　${item.title}`, true),
      paragraph(`来源　${item.source === "requirements" ? "需求说明" : "人工补充"}`, "ReportMeta"),
    ]),
    ...(model.requirementAttachments?.length ? [table(["需求附件", "大小"], model.requirementAttachments.map(file => [file.taskTitle ? `${file.taskTitle} · ${file.fileName}` : file.fileName, `${Math.ceil(file.size / 1024)} KB`]), [7638, 2000])] : []),
    ...(model.versionContents.length || model.requirementAttachments?.length ? [] : [paragraph("无版本内容", "ReportMeta")]),
    ...(scope ? [heading("四、通用回归测试范围"), ...prose(scope)] : []),
    ...(compatibilityGroups.length ? [heading(`${scope ? "五" : "四"}、兼容性与适配`)] : []),
    ...(compatibilityGroups.length ? [table(["平台", "任务进度", "系统及版本"], compatibilityRows, [1500, 1500, 6638])] : []),
    heading(`${["四", "五", "六"][Number(Boolean(scope)) + Number(compatibilityGroups.length > 0)]}、遗留缺陷`),
    ...(model.bugs.length ? [table(["编号", "问题描述", "优先级", "负责人", "状态"], sortedReportBugs(model.bugs).map(bug => [
      { text: `#${bug.id}`, link: bug.url }, bug.title, [1, 2, 3, 4].includes(bug.priority) ? `P${bug.priority}` : "未分级", bug.owner || "未分配", reportStatusLabel(bug.status),
    ]), [900, 4988, 950, 1500, 1300], [0, 2, 4])] : [paragraph("无遗留缺陷", "ReportMeta")]),
    ...(model.dataQualityWarnings.length ? [heading("数据范围与限制"), ...model.dataQualityWarnings.map(value => paragraph(value, "ReportBody", { numbering: { reference: "report-warnings", level: 0 } }))] : []),
    ...signing(report),
    heading("报告归档"),
    table(["归档字段", "记录"], [["报告编号", report.id], ["规则集", `${report.ruleSetId} · v${doc.ruleSetVersion}`], ["模板", report.templateId]], [2000, 7638]),
    paragraph("SHA-256 内容指纹 · 内容摘要，尚未提供签名验真。", "ReportMeta", { spacing: { before: 180, after: 60 }, keepNext: true }),
    paragraph(report.fingerprint, "ReportCode"),
  ];
  const paragraphStyles: IParagraphStyleOptions[] = Object.entries(textStyles).map(([id, run]) => ({
    id, name: ({ ReportBody: "报告正文", ReportMeta: "报告辅助信息", ReportLead: "报告结论", ReportTable: "报告表格", ReportCode: "报告指纹" })[id],
    basedOn: "Normal", next: "ReportBody", quickFormat: true,
    run: { font, ...run, sizeComplexScript: run.size }, paragraph: { spacing: { after: id === "ReportMeta" ? 100 : 160, line: 330 } },
  }));
  return Packer.toBuffer(new Document({
    title: doc.reportTitle, subject: doc.taskTitle, creator: PLATFORM_BRAND.name, description: "冻结测试报告",
    styles: { default: {
      document: { run: { font, size: 22, sizeComplexScript: 22, color: "252925" }, paragraph: { spacing: { after: 160, line: 330 } } },
      title: { run: { font, size: 52, bold: true, color: "000000" }, paragraph: { spacing: { before: 80, after: 180 }, keepNext: true } },
      heading1: { run: { font, size: 32, bold: true, color: "000000" }, paragraph: { spacing: { before: 360, after: 180 }, keepNext: true, outlineLevel: 0 } },
      heading2: { run: { font, size: 24, bold: true, color: "000000" }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
    }, paragraphStyles },
    numbering: { config: ["report-risks", "report-warnings"].map(reference => ({ reference, levels: [{
      level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 420, hanging: 420 } }, run: { font, size: 22, color: "667068" } },
    }] })) },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134, header: 500, footer: 500 } } }, children,
      headers: { default: new Header({ children: [new Paragraph({ tabStops: [{ type: TabStopType.RIGHT, position: pageWidth }], children: runs(`${doc.projectName}\t测试报告`, { size: 18, color: "000000" }) })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
        new TextRun({ font, children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], size: 18, color: "667068" }),
      ] })] }) },
    }],
  }));
}
