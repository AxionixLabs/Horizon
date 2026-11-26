import { AlignmentType, BorderStyle, Document, Footer, HeadingLevel, Packer, PageNumber, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType } from "docx";
import { groupReportCompatibility, compatibilityTable } from "./compatibility.js";
import { reportStatusLabel, reportRegressionText, sortedReportBugs, reportApprovalLabel } from "./presentation.js";
import type { TestReport } from "./types.js";

const pageWidth = 9638;
const font = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei" };
const border = { style: BorderStyle.SINGLE, size: 4, color: "D9D9D9" };
const paragraph = (text: string, bold = false) => new Paragraph({ spacing: { before: 80 }, children: [new TextRun({ text, bold })] });
const heading = (text: string, level: typeof HeadingLevel.HEADING_1 | typeof HeadingLevel.HEADING_2 = HeadingLevel.HEADING_1) => new Paragraph({ text, heading: level });

function table(headers: string[], rows: string[][], widths: number[]): Table {
  return new Table({
    width: { size: pageWidth, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: [headers, ...rows].map((values, index) => new TableRow({
      tableHeader: index === 0, cantSplit: true,
      children: values.map((text, column) => new TableCell({
        width: { size: widths[column]!, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
        margins: { top: 100, bottom: 100, left: 140, right: 140 },
        shading: { fill: index === 0 ? "303A33" : index % 2 === 0 ? "F3F5F2" : "FFFFFF" },
        children: [new Paragraph({ spacing: { after: 0, line: 260 }, children: [new TextRun({ text, size: 19, bold: index === 0, color: index === 0 ? "FFFFFF" : "252925" })] })],
      })),
    })),
  });
}

/** Native OOXML paragraphs and tables remain editable in Word and Pages. */
export async function renderTestReportDocx(report: TestReport): Promise<Buffer> {
  const model = report.model, doc = model.document;
  const scope = reportRegressionText(model).trim();
  const compatibilityGroups = groupReportCompatibility(model);
  const people = (names: string[]) => names.join("、") || "未配置";
  const children: Array<Paragraph | Table> = [
    new Paragraph({ text: doc.reportTitle, heading: HeadingLevel.TITLE }),
    paragraph(`${doc.projectName} / ${doc.testType}`),
    paragraph(`任务：${doc.taskTitle}`),
    paragraph(`客户端版本：${doc.clientVersions.join(" / ") || "未提供"}`),
    paragraph(`测试主责：${doc.owner}　测试支撑：${people(doc.testSupports)}`),
    paragraph(`开发人员：${people(doc.developers)}`),
    paragraph(`生成时间：${doc.generatedAt}`),
    heading("一、测试结论"),
    paragraph(`${reportApprovalLabel(report.approvalState)} · ${model.conclusion.unresolvedBugCount} 项未解决缺陷`, true),
    paragraph(model.conclusion.reviewText),
    ...model.conclusion.gateReasons.map(value => paragraph(`待确认：${value}`)),
    heading("二、风险及预警"),
    ...model.risks.map((value, index) => paragraph(`${index + 1}. ${value}`)),
    ...(model.risks.length ? [] : [paragraph("未配置风险说明")]),
    heading("三、版本内容"),
    ...model.versionContents.flatMap((item, index) => [heading(`${index + 1}. ${item.title}`, HeadingLevel.HEADING_2), paragraph(item.conclusion || "结论待补充"), paragraph(`来源：${item.source === "requirements" ? "需求文档" : "人工补充"}`)]),
    ...(scope ? [heading("四、通用回归测试范围"), ...scope.split("\n").map(line => paragraph(line))] : []),
    heading(`${scope ? "五" : "四"}、遗留缺陷`),
    ...(model.bugs.length ? [table(["编号", "问题描述", "优先级", "负责人", "状态"], sortedReportBugs(model.bugs).map(bug => [`#${bug.id}`, bug.title, [1, 2, 3, 4].includes(bug.priority) ? `P${bug.priority}` : "未分级", bug.owner || "未分配", reportStatusLabel(bug.status)]), [850, 5338, 850, 1700, 900])] : [paragraph("无遗留缺陷")]),
    ...(compatibilityGroups.length ? [heading(`${scope ? "六" : "五"}、兼容性与适配`)] : []),
    ...compatibilityGroups.flatMap(group => {
      const data = compatibilityTable(group);
      return [heading(`${group.label} · ${data.summary}`, HeadingLevel.HEADING_2),
        paragraph(group.targets.map(target => `${target.name}：${reportStatusLabel(target.progress)}${target.status === "blocked" ? " · 阻塞" : ""}`).join("；")),
        ...(data.rows.length ? [table(data.headers, data.rows, group.systems ? [4819, 4819] : [1800, 5038, 2800])] : [paragraph(data.empty)])];
    }),
    ...(compatibilityGroups.length ? [paragraph("兼容清单仅表示测试范围，实际验证结果以执行证据为准。")] : []),
    ...(model.dataQualityWarnings.length ? [heading("数据范围与限制"), ...model.dataQualityWarnings.map(value => paragraph(value))] : []),
    heading("报告签发"),
    paragraph(`签发状态：${reportApprovalLabel(report.approvalState)} · 报告版本 ${report.version ?? "未编号"} · 正文修正 ${report.contentHistory?.length ?? 0} 次`),
    ...(report.returnReview ? [paragraph(`打回原因：${report.returnReview.reason}`), paragraph(`打回人：${report.returnReview.displayName} · ${report.returnReview.returnedAt}`)] : []),
    ...(report.contentHistory ?? []).map(change => paragraph(`正文修正：${change.fields.join("、")}（${change.displayName} · ${change.editedAt}）${change.removedBugIds.length ? `；删除缺陷：${change.removedBugIds.map(id => `#${id}`).join("、")}` : ""}`)),
    ...(report.signatures ?? []).map(signature => paragraph(`签发人：${signature.displayName} · ${signature.signedAt}`)),
    paragraph("正文修正与缺陷删除仅对本报告生效，不修改禅道。"),
    heading("报告归档"),
    paragraph(`报告编号：${report.id}`),
    paragraph(`规则集：${report.ruleSetId} · v${doc.ruleSetVersion}　模板：${report.templateId}`),
    paragraph("SHA-256 内容指纹"),
    paragraph(report.fingerprint),
    paragraph("内容摘要，尚未提供签名验真。"),
  ];
  return Packer.toBuffer(new Document({
    title: doc.reportTitle, subject: doc.taskTitle, creator: "Quality lab", description: "冻结测试报告",
    styles: { default: {
      document: { run: { font, size: 21, color: "252925" }, paragraph: { spacing: { after: 130, line: 320 } } },
      title: { run: { font, size: 48, bold: true, color: "000000" }, paragraph: { spacing: { before: 0, after: 320 }, keepNext: true } },
      heading1: { run: { font, size: 28, bold: true, color: "000000" }, paragraph: { spacing: { before: 320, after: 180 }, keepNext: true } },
      heading2: { run: { font, size: 23, bold: true, color: "000000" }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true } },
    } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children,
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], size: 18, color: "727971" })] })] }) },
    }],
  }));
}
