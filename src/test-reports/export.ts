import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { renderTestReportDocx } from "./docx.js";
import { renderTestReportMarkdown } from "./page.js";
import { renderTestReportDocument, reportHtml } from "./document.js";
import type { TestReport } from "./types.js";

export type ReportExportFormat = "pdf" | "docx" | "md";
export interface TestReportExporter {
  export(report: TestReport, format: ReportExportFormat, signal?: AbortSignal): Promise<Buffer>;
}

export class ReportExportError extends Error {
  constructor(message: string) { super(message); }
}

export function reportExportFormat(value: string | null): ReportExportFormat | undefined {
  return value === "pdf" || value === "docx" || value === "md" ? value : value === null ? "pdf" : undefined;
}

/** Only frozen, escaped markup is rendered. No upstream URLs or scripts are loaded. */
export function createTestReportExporter(): TestReportExporter {
  let activePdfs = 0;
  async function pdf(report: TestReport, signal?: AbortSignal): Promise<Buffer> {
    if (activePdfs >= 2) throw new ReportExportError("PDF 导出繁忙，请稍后重试");
    if (signal?.aborted) throw new ReportExportError("下载已取消");
    activePdfs++;
    let browser: Browser | undefined;
    const deadline = AbortSignal.timeout(30_000);
    const cancel = signal ? AbortSignal.any([deadline, signal]) : deadline;
    const close = () => { void browser?.close().catch(() => {}); };
    cancel.addEventListener("abort", close, { once: true });
    try {
      const css = await readFile(resolve("dist/frontend/release-report.css"), "utf8");
      const executablePath = [chromium.executablePath(), "/usr/bin/chromium-browser", "/usr/bin/chromium", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
      if (!executablePath) throw new ReportExportError("PDF 渲染器未安装，请联系管理员");
      browser = await chromium.launch({ executablePath, headless: true, timeout: 10_000 });
      cancel.throwIfAborted();
      const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
      await context.route("**/*", route => route.abort());
      const page = await context.newPage();
      const markup = renderTestReportDocument(report, { standalone: true }).replaceAll('<details class="rd-disclosure">', '<details class="rd-disclosure" open>');
      await page.setContent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${reportHtml(report.model.document.reportTitle)}</title><style>${css}</style></head><body class="rd-document" data-theme="light">${markup}</body></html>`, { waitUntil: "load", timeout: 10_000 });
      return await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
    } catch (error) {
      if (error instanceof ReportExportError) throw error;
      throw new ReportExportError(cancel.aborted ? "PDF 导出超时或下载已取消，请重试" : "PDF 导出失败，请稍后重试");
    } finally {
      cancel.removeEventListener("abort", close);
      await browser?.close().catch(() => {});
      activePdfs--;
    }
  }
  return { async export(report, format, signal) {
    if (format === "pdf") return pdf(report, signal);
    if (format === "docx") return renderTestReportDocx(report);
    return Buffer.from(renderTestReportMarkdown(report), "utf8");
  } };
}
