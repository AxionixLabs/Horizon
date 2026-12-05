import { renderTestReportDocx } from "./docx.js";
import { renderTestReportMarkdown } from "./page.js";
import { zipSync } from "fflate";
import { createArtifactManifest, type TestReportSigningConfig } from "./signing.js";
import type { TestReport } from "./types.js";

export type ReportExportFormat = "docx" | "md" | "bundle";
export interface TestReportExporter {
  export(report: TestReport, format: ReportExportFormat, signal?: AbortSignal): Promise<Buffer>;
}

export class ReportExportError extends Error {
  constructor(message: string) { super(message); }
}

export function reportExportFormat(value: string | null): ReportExportFormat | undefined {
  return value === "docx" || value === "md" || value === "bundle" ? value : undefined;
}

export function createTestReportExporter(signing?: TestReportSigningConfig): TestReportExporter {
  return { async export(report, format, signal) {
    if (signal?.aborted) throw new ReportExportError("下载已取消");
    if (format === "docx") return renderTestReportDocx(report, signing?.verificationBaseUrl);
    const markdown = Buffer.from(renderTestReportMarkdown(report), "utf8");
    if (format === "md") return markdown;
    if (!signing?.privateKeyPem) throw new ReportExportError("当前环境未配置报告签名私钥，暂不能生成验真下载包");
    const document = await renderTestReportDocx(report, signing.verificationBaseUrl);
    const artifactName = `${report.id}.docx`;
    let signed;
    try { signed = createArtifactManifest(report, document, artifactName, "docx", signing); }
    catch (error) { throw new ReportExportError(error instanceof Error ? error.message : "报告没有可用于下载验真的数字签名"); }
    const manifest = Buffer.from(JSON.stringify(signed.manifest, null, 2) + "\n", "utf8");
    const signature = Buffer.from(signed.signature + "\n", "utf8");
    const verifyHint = Buffer.from(`在线验真地址\n${signed.manifest.verificationUrl}\n\n请将本 ZIP 上传到验真页面，检查签发人、数字签名和报告文件。\n`, "utf8");
    return Buffer.from(zipSync({ [artifactName]: new Uint8Array(document), "manifest.json": new Uint8Array(manifest), "manifest.sig": new Uint8Array(signature), "验真说明.txt": new Uint8Array(verifyHint) }));
  } };
}
