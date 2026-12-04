import { REPORT_REQUIREMENT_HEADERS, reportRequirementTableRows, reportStatusLabel } from "../presentation.js";
import type { TestReport } from "../types.js";
import { reportHtml as h } from "../html.js";
import { externalLink, icon } from "./shared.js";
import { platformLabel } from "../../release-testing/catalog.js";

function requirementText(text: string): string {
  return text.split(/(https?:\/\/[^\s<>"'，。；！？、（）]+)/gu).map(part => {
    const link = /^https?:\/\//.test(part) ? externalLink(part) : undefined;
    return link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${h(part)}</a>` : h(part);
  }).join("");
}

export function renderReportRequirements(report: TestReport): string {
  const attachments = report.model.requirementAttachments ?? [];
  const sourceGroups = (["requirements", "manual"] as const).map(source => ({ source, items: report.model.versionContents.filter(item => item.source === source) })).filter(group => group.items.length);
  let index = 0;
  const content = sourceGroups.map(group => `<section class="rd-requirement-source" data-requirement-source="${group.source}"><header><strong>${group.source === "requirements" ? "需求说明" : "人工补充"}</strong><span>${group.items.length} 项</span></header><ol class="rd-changes">${group.items.map(item => `<li><span class="rd-change-index">${++index}</span><div><h3>${requirementText(item.title)}</h3></div></li>`).join("")}</ol></section>`).join("");
  const rows = reportRequirementTableRows(report.model);
  const body = rows.map(({ task, platform }) => {
    const progress = platform.status === "completed" ? "内测已完成" : reportStatusLabel(platform.status);
    return `<tr><td><a href="/management?task=${encodeURIComponent(task.candidateId)}#tasks" target="_blank" rel="noopener noreferrer">${h(task.title)}</a><small class="rd-requirement-type">${h(task.testType)}</small></td><td>${h(task.owner)}</td><td>${h(`${platformLabel(platform.platform)} · ${platform.version || "未填写版本"}`)}</td><td>${h(progress)}</td></tr>`;
  }).join("");
  const scope = rows.length ? `<div class="rd-subsection-label">关联需求与提测范围</div><div class="rd-requirement-scope" role="region" aria-label="关联需求与测试范围" tabindex="0"><table><thead><tr>${REPORT_REQUIREMENT_HEADERS.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>` : "";
  return `${scope}${content ? `<div class="rd-subsection-label">版本变更内容</div><div class="rd-requirement-sources">${content}</div>` : ""}${attachments.length ? `<div class="rd-requirement-attachments" aria-label="需求附件">${attachments.map(file => `<a class="rd-requirement-file" href="/api/v1/management/task-attachments/${encodeURIComponent(file.id)}" download aria-label="下载需求附件：${h(file.fileName)}">${icon("document")}<span><strong title="${h(file.fileName)}">${h(file.fileName)}</strong><small>${file.taskTitle ? `${h(file.taskTitle)} · ` : ""}${file.size < 1024 * 1024 ? `${Math.ceil(file.size / 1024)} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`}</small></span>${icon("download")}</a>`).join("")}</div>` : ""}`;
}
