import type { TestReport } from "../types.js";
import { reportHtml as h } from "../html.js";
import { externalLink, icon } from "./shared.js";

function requirementText(text: string): string {
  return text.split(/(https?:\/\/[^\s<>"'，。；！？、（）]+)/gu).map(part => {
    const link = /^https?:\/\//.test(part) ? externalLink(part) : undefined;
    return link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${h(part)}</a>` : h(part);
  }).join("");
}

export function renderReportRequirements(report: TestReport): string {
  const attachments = report.model.requirementAttachments ?? [];
  return `<ol class="rd-changes">${report.model.versionContents.map((item, index) => `<li><span class="rd-change-index">${index + 1}</span><div><h3>${requirementText(item.title)}</h3><small>${item.source === "requirements" ? "需求说明" : "人工补充"}</small></div></li>`).join("")}</ol>${attachments.length ? `<div class="rd-requirement-attachments" aria-label="需求附件">${attachments.map(file => `<a class="rd-requirement-file" href="/api/v1/management/task-attachments/${encodeURIComponent(file.id)}" download aria-label="下载需求附件：${h(file.fileName)}">${icon("document")}<span><strong title="${h(file.fileName)}">${h(file.fileName)}</strong><small>${file.size < 1024 * 1024 ? `${Math.ceil(file.size / 1024)} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`}</small></span>${icon("download")}</a>`).join("")}</div>` : ""}`;
}
