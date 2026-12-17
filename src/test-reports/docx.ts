import { PLATFORM_BRAND } from "../branding.js";
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, ImageRun, LevelFormat, Packer, PageNumber, Paragraph, Table, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, VerticalAlign, WidthType } from "docx";
import type { IParagraphOptions, IParagraphStyleOptions, IRunOptions, ParagraphChild } from "docx";
import type { TestReport } from "./types.js";
import { groupReportCompatibility } from "./compatibility.js";
import { reportDocumentContent, reportDownloadSigningSection, type ReportContentField, type ReportContentTable, type ReportDocumentBlock, type ReportDocumentContent, type ReportDocumentSection } from "./content.js";
import { reportVerificationUrl } from "./signing.js";
import qrcode from "qrcode-generator";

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

type Cell = string | { text: string; link?: string };

function table(headers: string[], rows: Cell[][], widths: number[], centered: number[] = [], repeatHeader = false): Table {
  return new Table({
    width: { size: pageWidth, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: [headers, ...rows].map((values, index) => new TableRow({
      // `tblHeader` is a pagination instruction, not a visual style.  Mark
      // only the actual long-running table header; emitting `tblHeader=off`
      // on every other row makes some importers associate adjacent tables.
      ...(repeatHeader && index === 0 ? { tableHeader: true } : {}),
      // Long user-authored records may flow across pages instead of leaving a large gap.
      cantSplit: index === 0 || values.every(value => (typeof value === "string" ? value : value.text).length < 500),
      children: values.map((value, column) => {
        const text = typeof value === "string" ? value : value.text;
        const children: ParagraphChild[] = runs(text, { ...textStyles.ReportTable, bold: index === 0, color: index === 0 ? "FFFFFF" : "252925" });
        const link = typeof value === "string" ? undefined : value.link;
        return new TableCell({
          width: { size: widths[column]!, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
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

function renderContentTable(content: ReportContentTable): Table {
  const count = content.columns.length;
  const widths = content.widths?.length === count ? content.widths : count === 2 ? [2500, pageWidth - 2500] : Array.from({ length: count }, () => Math.floor(pageWidth / count));
  const rows = content.rows.map(row => content.columns.map(column => row[column.key] ?? { text: "" }));
  return table(content.columns.map(column => column.label), rows.length ? rows : [content.columns.map((_, index) => ({ text: index === 0 ? content.empty : "" }))], widths, [], content.repeatHeader === true);
}

/** Keep the downloaded report cover readable without duplicating the full metadata list. */
function renderCompactMetadata(fields: ReportContentField[]): Table {
  // Keep the cover metadata compact: the label column matches its text width,
  // the value column is just wide enough for a date/owner, and the table ends
  // there instead of stretching across the page.
  const labelWidth = 2200;
  const valueWidth = 3500;
  const widths = [labelWidth, valueWidth];
  return new Table({
    width: { size: labelWidth + valueWidth, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: fields.map(field => new TableRow({
      cantSplit: true,
      children: [
        new TableCell({ width: { size: widths[0]!, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 }, shading: { fill: "F3F5F2" }, children: [
            new Paragraph({ style: "ReportTable", spacing: { after: 0, line: 280 }, children: runs(field.label, { ...textStyles.ReportTable, bold: true, color: "385A47" }) }),
          ] }),
        new TableCell({ width: { size: widths[1]!, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 }, children: [
            new Paragraph({ style: "ReportTable", spacing: { after: 0, line: 280 }, children: runs(field.value, textStyles.ReportTable) }),
          ] }),
      ],
    })),
  });
}

function renderContentBlock(block: ReportDocumentBlock): Array<Paragraph | Table> {
  if (block.kind === "table") return [renderContentTable(block.table)];
  if (block.kind === "list") return block.items.map(item => paragraph(`• ${item}`, block.style === "meta" ? "ReportMeta" : "ReportBody"));
  return prose(block.text, block.style === "meta" ? "ReportMeta" : block.style === "lead" ? "ReportLead" : "ReportBody");
}

/**
 * Keep adjacent tables structurally separate in the DOCX XML.  Word itself
 * handles back-to-back tables well, but other renderers can carry a repeated
 * header across the boundary when there is no paragraph between them.
 */
function renderContentBlocks(blocks: ReportDocumentBlock[]): Array<Paragraph | Table> {
  const rendered: Array<Paragraph | Table> = [];
  let previousWasTable = false;
  for (const block of blocks) {
    if (previousWasTable && block.kind === "table") {
      rendered.push(new Paragraph({ spacing: { before: 0, after: 0, line: 1 }, children: [] }));
    }
    rendered.push(...renderContentBlock(block));
    previousWasTable = block.kind === "table";
  }
  return rendered;
}

function renderContentSection(section: ReportDocumentSection, number?: number): Array<Paragraph | Table> {
  const numerals = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const title = number === undefined ? section.title : `${numerals[number - 1] ?? number}、${section.title}`;
  return [heading(title), ...(section.detail ? [paragraph(section.detail, "ReportMeta")] : []), ...renderContentBlocks(section.blocks)];
}

function compactCompatibilityRows(systems: Array<{ system: string; version: string }>): string[][] {
  const versions = new Map<string, string[]>();
  for (const system of systems) versions.set(system.system, [...(versions.get(system.system) ?? []), system.version]);
  return [...versions].map(([system, values]) => [`${system}　${values.join(" · ")}`]);
}

function verificationQrDataUrl(url: string): string {
  const code = qrcode(0, "L");
  code.addData(url);
  code.make();
  return code.createDataURL(3, 0);
}

/** Keep the verification address and its QR code together in the downloaded report. */
function renderVerificationBlock(url: string): Table {
  const qr = verificationQrDataUrl(url);
  return new Table({
    width: { size: pageWidth, type: WidthType.DXA }, columnWidths: [pageWidth - 2100, 2100], layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: [new TableRow({ cantSplit: true, children: [
      new TableCell({ width: { size: pageWidth - 2100, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
        margins: { top: 150, bottom: 150, left: 180, right: 180 }, shading: { fill: "F3F7F3" }, children: [
          new Paragraph({ spacing: { after: 70, line: 260 }, children: runs("在线验真", { size: 20, bold: true, color: "385A47" }) }),
          new Paragraph({ spacing: { after: 0, line: 260 }, children: [new ExternalHyperlink({ link: url, children: runs(url, { ...textStyles.ReportCode, color: "385A47" }) })] }),
        ] }),
      new TableCell({ width: { size: 2100, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
        margins: { top: 100, bottom: 100, left: 100, right: 100 }, shading: { fill: "F3F7F3" }, children: [
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240 }, children: [new ImageRun({ type: "gif", data: qr, transformation: { width: 76, height: 76 }, altText: { title: "在线验真二维码", description: "扫描二维码打开在线验真页面" } })] }),
        ] }),
    ] })],
  });
}

/** Keep the downloadable report's compatibility hierarchy aligned with the reading view. */
function renderCompatibilitySection(report: TestReport, section: ReportDocumentSection, number?: number): Array<Paragraph | Table> {
  const numerals = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const blocks: Array<Paragraph | Table> = [heading(number === undefined ? section.title : `${numerals[number - 1] ?? number}、${section.title}`)];
  const requirements = new Map<string, { title?: string; platforms: Array<{ label: string; systems: Array<{ system: string; version: string }> }> }>();
  for (const group of groupReportCompatibility(report.model)) for (const task of group.tasks) {
    const key = `${task.candidateId ?? ""}\u0000${task.title ?? ""}`;
    const requirement = requirements.get(key) ?? { title: task.title, platforms: [] };
    requirement.platforms.push({ label: group.label, systems: task.systems });
    requirements.set(key, requirement);
  }
  const entries = [...requirements.values()];
  const showRequirementTitles = entries.length > 1 || entries.some(requirement => requirement.title);
  entries.forEach((requirement, index) => {
    if (showRequirementTitles) blocks.push(paragraph(`${index + 1}　${requirement.title || "当前需求"}`, "ReportMeta"));
    for (const platform of requirement.platforms) {
      blocks.push(paragraph(`${platform.label}　·　${platform.systems.length} 个系统版本`, "ReportMeta"));
      const rows = compactCompatibilityRows(platform.systems);
      blocks.push(table(["系统及版本"], rows.length ? rows : [["该需求未配置兼容系统"]], [pageWidth]));
    }
  });
  return blocks;
}

/** Native Word styles, lists, links and tables remain editable in the downloaded document. */
export async function renderTestReportDocx(report: TestReport, verificationBaseUrl?: string): Promise<Buffer> {
  const content = reportDocumentContent(report);
  const verificationUrl = reportVerificationUrl(report.id, verificationBaseUrl);
  const archive: ReportContentTable = {
    ...content.archive,
    widths: [1800, pageWidth - 1800],
    rows: [...content.archive.rows,
      { label: { text: "内容指纹" }, value: { text: content.fingerprint } },
      { label: { text: "数字签名" }, value: { text: report.signatures?.at(-1)?.signature ? `Ed25519 · ${report.signatures.at(-1)?.keyId ?? "未知密钥"}` : "未生成数字签名" } },
    ],
  };
  let sectionNumber = 0;
  const numberedSections = content.sections.flatMap(section => {
    const number = section.key === "warnings" ? undefined : ++sectionNumber;
    return section.key === "compatibility" ? renderCompatibilitySection(report, section, number) : renderContentSection(section, number);
  });
  const children: Array<Paragraph | Table> = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: runs(content.title, { size: 52, bold: true, color: "000000" }) }),
    renderCompactMetadata(content.compactMetadata),
    ...numberedSections,
    ...renderContentSection(reportDownloadSigningSection(content)),
    heading(content.archiveTitle),
    renderContentTable(archive),
    paragraph("\u00a0", "ReportMeta", { keepNext: true, spacing: { before: 0, after: 0, line: 240 } }),
    renderVerificationBlock(verificationUrl),
  ];
  const paragraphStyles: IParagraphStyleOptions[] = Object.entries(textStyles).map(([id, run]) => ({
    id, name: ({ ReportBody: "报告正文", ReportMeta: "报告辅助信息", ReportLead: "报告结论", ReportTable: "报告表格", ReportCode: "报告指纹" })[id],
    basedOn: "Normal", next: "ReportBody", quickFormat: true,
    run: { font, ...run, sizeComplexScript: run.size }, paragraph: { spacing: { after: id === "ReportMeta" ? 100 : 160, line: 330 } },
  }));
  return Packer.toBuffer(new Document({
    title: content.title, subject: content.documentProperties.subject, creator: PLATFORM_BRAND.name, description: content.documentProperties.description,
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
      headers: { default: new Header({ children: [new Paragraph({ tabStops: [{ type: TabStopType.RIGHT, position: pageWidth }], children: runs(content.documentProperties.header, { size: 18, color: "000000" }) })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
        new TextRun({ font, children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], size: 18, color: "667068" }),
      ] })] }) },
    }],
  }));
}
