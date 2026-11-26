import type { ReportSigner, TestReport, ReportVersionEntry } from "./types.js";
import { PROJECT_LOGO_CONFIG } from "../release-testing/project-logos.js";
import { platformLabel } from "../release-testing/catalog.js";
import { reportStatusLabel, reportRegressionText, sortedReportBugs, reportApprovalLabel } from "./presentation.js";
import { groupReportCompatibility, compatibilityTable } from "./compatibility.js";

/** Shared, escaped report markup for the React reader and standalone document. */
export function reportHtml(value: unknown): string {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function date(value: string): string {
  return Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value)) : "时间未提供";
}

function externalLink(value: string): string | undefined {
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? reportHtml(url.href) : undefined; }
  catch { return undefined; }
}

const iconPaths = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
  moon: '<path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  print: '<path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6Z"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  external: '<path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  document: '<path d="M8 3H5v18h14V7l-4-4H8Zm6 0v5h5M8 12h8M8 16h6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  desktop: '<path d="M3 3h18v14H3Zm9 14v4m-5 0h10"/>',
  up: '<path d="M12 20V4m-6 6 6-6 6 6"/>',
  previous: '<path d="M19 12H5m5-5-5 5 5 5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  fingerprint: '<path d="M8 16c.5-2 .5-4 .5-5a3.5 3.5 0 0 1 7 0c0 4-.5 7-2 10M5 15c.5-1.5.5-3 .5-4a6.5 6.5 0 0 1 13 0c0 2 0 3.5-.5 5M2.5 11a9.5 9.5 0 0 1 19 0M12 11c0 5-1 8-2 10M4 18l-1 2m14-1-1 3"/>',
};
const icon = (name: keyof typeof iconPaths) => `<svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`;

export interface ReportDocumentOptions {
  standalone?: boolean;
  downloadHref?: string;
  downloadHrefs?: Partial<Record<"docx" | "md", string>>;
  preview?: boolean;
  canSign?: boolean;
  canGenerate?: boolean;
  projectLogoDataUrl?: string;
  signer?: ReportSigner;
}

function projectLogo(options: ReportDocumentOptions): string {
  return options.projectLogoDataUrl && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(options.projectLogoDataUrl) ? options.projectLogoDataUrl : PROJECT_LOGO_CONFIG.generic;
}

function renderReportSigning(report: TestReport, options: ReportDocumentOptions): string {
  const h = reportHtml, doc = report.model.document;
  const logo = projectLogo(options);
  const signer = options.signer, name = signer?.displayName?.trim() || signer?.username?.trim() || "当前账号";
  const role = signer?.roles.includes("super_admin") ? "超管" : signer?.roles.includes("admin") ? "管理员" : "成员";
  const platformIds = [...new Set(report.model.platformResults.map(target => target.platform))];
  const labels = platformIds.map(platformLabel).sort((a, b) => b.length - a.length);
  const platforms = platformIds.map(platform => {
    const label = platformLabel(platform);
    // Match the longest label so Android Tablet versions cannot be assigned to Android.
    const versions = doc.clientVersions.filter(value => labels.find(item => value.startsWith(`${item} `)) === label).map(value => value.slice(label.length + 1));
    const version = [...new Set(versions)].join(" / ") || "未提供版本";
    return `<div class="rd-sign-platform"><img data-sign-platform="${h(platform)}" alt="" width="24" height="24"><span><small>${h(label)}</small><strong>${h(version)}</strong></span></div>`;
  }).join("");
  return `<dialog class="rd-sign-dialog" aria-labelledby="report-sign-title" data-sign-state="idle"><form data-sign-form>
<header class="rd-sign-header"><h2 id="report-sign-title">${icon("document")}签发报告</h2><button type="button" class="rd-control rd-icon-only" data-sign-close aria-label="关闭签发确认">${icon("close")}</button></header>
<div class="rd-sign-body"><div class="rd-sign-paper-stack"><section class="rd-sign-paper" aria-label="本次签发的报告">
<p class="rd-sign-type">${h(doc.testType)} · 测试报告</p><div class="rd-sign-project"><img class="rd-sign-project-logo" src="${h(logo)}" alt="" width="36" height="36"><h3>${h(doc.projectName)}</h3></div>
<p class="rd-sign-task">${h(doc.taskTitle)}</p><div class="rd-sign-platforms" aria-label="签发平台与版本">${platforms}</div>
<div class="rd-sign-record"><div class="rd-sign-record-copy"><span>报告指纹</span><code title="${h(report.fingerprint)}">${h(report.fingerprint.slice(0, 12).match(/.{1,4}/g)?.join(" · ") || report.fingerprint)}</code><small data-sign-summary></small><span class="rd-sign-receipt" data-sign-receipt></span></div>
<div class="rd-sign-orbit" aria-hidden="true"><svg class="rd-sign-ring" viewBox="0 0 100 100"><circle class="rd-sign-track" cx="50" cy="50" r="44"/><circle class="rd-sign-progress" cx="50" cy="50" r="44" pathLength="100"/></svg><div class="rd-sign-ring-center"><div class="rd-sign-ring-icons"><span class="rd-sign-print">${icon("fingerprint")}</span><span class="rd-sign-check">${icon("check")}</span></div><span data-sign-state-label>等待签发</span></div></div></div>
</section></div><div class="rd-sign-person-slot"><div class="rd-sign-person"><span class="rd-sign-avatar">${icon("user")}</span><div class="rd-sign-person-name"><strong>${h(name)}</strong><small>${role}</small></div><span class="rd-sign-person-note">签发后进入待发布</span></div><p data-sign-error role="alert"></p></div>
<button type="button" class="rd-sign-hold" data-sign-hold aria-label="按住三秒签发报告，提前松开取消" disabled>${icon("fingerprint")}<span data-sign-button-label>长按 3 秒，确认签发</span><span data-sign-counter aria-hidden="true">3.0 s</span></button><p class="rd-sign-live" data-sign-live role="status" aria-live="polite"></p></div>
</form></dialog>`;
}

export function renderReportApproval(report: TestReport): string {
  const signed = report.approvalState === "signed", signature = report.signatures?.at(-1), h = reportHtml;
  const returned = report.returnReview;
  const summary = returned ? `${returned.displayName} · ${date(returned.returnedAt)} · ${returned.reason}`
    : signed && signature ? `${signature.displayName} · ${date(signature.signedAt)}` : "核对本版报告后签发；需要补充或修正内容时，填写原因打回修订。";
  return `<div class="rd-signoff-copy"><span>评审工作台 · ${report.version ? `第 ${report.version} 版` : "冻结快照"}</span>
<div class="rd-signoff-state"><strong>${signed ? "已签发 · 测试通过" : reportApprovalLabel(report.approvalState)}</strong>${signed ? '<div class="rd-seal" aria-label="报告已签发"><span>测试通过</span><small>已签发</small></div>' : ""}</div>
<p class="rd-signoff-summary" title="${h(summary)}">${h(summary)}</p><small>评估版本 ${report.reviewRevision ?? 0} · ${report.bugReviews?.length ?? 0} 项评估不解</small><p class="rd-review-warning">${h(report.signingBlockedReason || "一人签发即可放行本报告覆盖的平台")}</p></div>
<div class="rd-signoff-action"><button type="button" id="sign-test-report" class="rd-control rd-primary" disabled data-report-sign>${signed ? "已完成签发" : "签发报告"}</button><button type="button" class="rd-control" disabled data-report-return>打回修订</button><button type="button" class="rd-control" data-report-versions>版本记录</button>
${report.latestReportId ? `<a class="rd-control rd-revision-link" href="/api/v1/test-reports/${encodeURIComponent(report.latestReportId)}/page">打开最新报告</a>` : `<a class="rd-control rd-revision-link" data-report-revise href="/management?task=${encodeURIComponent(report.candidateId)}#tasks" target="_blank" rel="noopener noreferrer">返回总览修订</a>`}</div>`;
}

export function renderReportVersions(entries: ReportVersionEntry[], currentId: string): string {
  const h = reportHtml;
  return entries.map(entry => `<article class="rd-version-record"${entry.id === currentId ? ' aria-current="true"' : ""}><header><strong>${entry.version ? `第 ${entry.version} 版` : "冻结快照"}</strong><span>${entry.deletedAt ? "已删除" : reportApprovalLabel(entry.approvalState)}${entry.id === currentId ? " · 当前阅读" : ""}</span></header><p>${h(date(entry.generatedAt))}${entry.generatedBy ? ` · ${h(entry.generatedBy)}` : ""}</p><p>${entry.platforms.map(platform => h(platformLabel(platform))).join(" · ")}</p>${entry.returnReview ? `<blockquote><strong>打回原因</strong>${h(entry.returnReview.reason)}<small>${h(entry.returnReview.displayName)} · ${h(date(entry.returnReview.returnedAt))}</small></blockquote>` : ""}${entry.signers.length ? `<p>签发人：${h(entry.signers.join("、"))}</p>` : ""}${entry.deletedAt ? `<small>删除于 ${h(date(entry.deletedAt))}</small>` : `<a class="rd-control" href="/api/v1/test-reports/${encodeURIComponent(entry.id)}/page" target="_blank" rel="noopener noreferrer">${entry.id === currentId ? "查看本版" : "查看报告"}</a>`}</article>`).join("");
}

function renderRevisionDialogs(): string {
  return `<dialog class="rd-bug-dialog rd-return-dialog" aria-labelledby="report-return-title"><form data-return-form><header><div><p>报告修订</p><h2 id="report-return-title">打回修订</h2></div><button type="button" class="rd-control rd-icon-only" data-return-close aria-label="关闭打回修订">${icon("close")}</button></header><p class="rd-return-description">打回后，本版报告停止签发。任务主责补充内容并生成新版后，重新提交评审；本次原因与版本记录将保留。</p><label class="rd-review-field">打回原因<textarea name="returnReason" maxlength="2000" required placeholder="说明需要补充或修正的内容"></textarea></label><p class="rd-return-error" data-return-error role="alert"></p><footer><button type="button" class="rd-control" data-return-close>取消</button><button type="submit" class="rd-control rd-primary">确认打回</button></footer></form></dialog>
<dialog class="rd-bug-dialog rd-versions-dialog" aria-labelledby="report-versions-title"><header><div><p>同一任务 · 不同发布范围</p><h2 id="report-versions-title">报告版本记录</h2></div><button type="button" class="rd-control rd-icon-only" data-versions-close aria-label="关闭版本记录">${icon("close")}</button></header><div class="rd-version-records" data-version-records role="status"></div></dialog>`;
}

export function renderReportBugAssessment(report: TestReport, bugId: number): string {
  const review = report.bugReviews?.find(item => item.bugId === bugId), h = reportHtml;
  return `<button type="button" class="rd-review-trigger${review ? " is-assessed" : ""}" data-review-bug="${bugId}" aria-haspopup="dialog">${review ? "评估不解" : "评估"}</button>${review ? `<p class="rd-review-note">${h(review.reason)}</p><small class="rd-review-author">${h(review.displayName)} · ${h(date(review.reviewedAt))}</small>` : ""}`;
}

export function renderTestReportDocument(report: TestReport, options: ReportDocumentOptions = {}): string {
  const model = report.model, doc = model.document, h = reportHtml;
  const id = encodeURIComponent(report.id);
  const formats = [
    { key: "docx", format: "docx", label: "Word 文档", detail: "DOCX · 可继续编辑" },
    { key: "pages", format: "docx", label: "Pages 可编辑文档", detail: "DOCX · 用 Pages 打开后可另存为 .pages" },
    { key: "md", format: "md", label: "Markdown", detail: "MD · 纯文本与归档" },
  ] as const;
  const downloads = `<div class="rd-download"><button type="button" class="rd-control rd-primary" data-report-download-toggle aria-label="下载报告" aria-haspopup="menu" aria-expanded="false" aria-controls="report-download-menu">${icon("download")}<span>下载报告</span>${icon("chevron")}</button><div id="report-download-menu" class="rd-download-menu" role="menu" aria-label="下载格式" hidden><p>选择下载格式</p>${formats.map(item => `<a role="menuitem" href="${h(options.downloadHrefs?.[item.format] ?? (item.format === "md" ? options.downloadHref : undefined) ?? `/api/v1/test-reports/${id}/download?format=${item.format}`)}" download data-report-download="${item.key}" data-report-extension="${item.format}"><span class="rd-format-icon">${item.format === "md" ? "MD" : item.key === "pages" ? "P" : item.format.toUpperCase()}</span><span class="rd-format-text"><strong>${item.label}<small data-report-recommended hidden>推荐</small></strong><span>${item.detail}</span></span></a>`).join("")}</div></div>`;
  const groups = groupReportCompatibility(model);
  const hasCompatibility = groups.length > 0;
  const deviceCount = groups.reduce((sum, group) => sum + (group.systems?.length ?? group.devices.length), 0);
  const scopeText = reportRegressionText(model);
  const hasScope = Boolean(scopeText.trim());
  const matrixBased = model.compatibilitySystems !== undefined;
  const priorityKey = (value: number) => [1, 2, 3, 4].includes(value) ? String(value) : "unclassified";
  const priorities = [1, 2, 3, 4].map((priority, index) => ({ key: String(priority), label: `P${priority}`, count: model.bugs.filter(bug => bug.priority === priority).length, color: ["#e7af86", "#b6c6af", "#879e8c", "#708a80"][index]! }));
  const unknown = model.bugs.filter(bug => ![1, 2, 3, 4].includes(bug.priority)).length;
  if (unknown) priorities.push({ key: "unclassified", label: "未分级", count: unknown, color: "#a7aaa4" });
  const total = model.bugs.length;
  const circumference = 2 * Math.PI * 64;
  let offset = 0;
  const arcs = priorities.filter(item => item.count).map(item => {
    const size = item.count / Math.max(total, 1) * circumference;
    const arc = `<circle data-report-arc="${item.key}" cx="84" cy="84" r="64" fill="none" stroke="${item.color}" stroke-width="10" stroke-dasharray="${Math.max(0, size - 5)} ${circumference}" stroke-dashoffset="${-offset}"/>`;
    offset += size;
    return arc;
  }).join("");
  const ticks = Array.from({ length: 60 }, (_, index) => `<path d="M84 ${index % 5 === 0 ? 3 : 5}v${index % 5 === 0 ? 5 : 3}" transform="rotate(${index * 6} 84 84)"/>`).join("");
  const bugFilters = `<div class="rd-bug-tools" data-report-enhancement><div class="rd-filters" role="group" aria-label="按缺陷优先级筛选"><button type="button" data-report-priority="all" aria-pressed="true">全部 <span>${total}</span></button>${priorities.filter(item => item.count).map(item => `<button type="button" data-report-priority="${item.key}" aria-pressed="false">${item.label} <span>${item.count}</span></button>`).join("")}</div><span class="rd-filter-count" data-report-filter-count role="status">显示全部 ${total} 项</span></div>`;
  const chapterCount = 5 + Number(hasScope) + Number(hasCompatibility);
  const readingTools = `<div class="rd-reading-tools" data-report-enhancement><div class="rd-reading-status"><span>阅读位置</span><span data-report-read-label>0%</span></div><div class="rd-reading-meter" role="progressbar" aria-label="报告阅读位置" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-report-read-meter><span data-report-read-bar></span></div><div class="rd-chapter-controls"><button type="button" class="rd-control rd-icon-only" data-report-step="-1" aria-label="上一节" disabled>${icon("previous")}</button><span data-report-chapter-count>1 / ${chapterCount}</span><button type="button" class="rd-control rd-icon-only" data-report-step="1" aria-label="下一节">${icon("arrow")}</button></div></div>`;
  const bugDialog = `<dialog class="rd-bug-dialog" aria-labelledby="report-bug-dialog-title"><header><div><p>遗留缺陷 · 冻结快照</p><h2 id="report-bug-dialog-title" data-report-bug-id></h2></div><button type="button" class="rd-control rd-icon-only" data-report-action="close-bug" aria-label="关闭缺陷详情" autofocus>${icon("close")}</button></header><p class="rd-bug-full-title" data-report-bug-title></p><dl><div><dt>优先级</dt><dd data-report-bug-priority></dd></div><div><dt>负责人</dt><dd data-report-bug-owner></dd></div><div><dt>禅道状态</dt><dd data-report-bug-status></dd></div></dl><footer><span>内容来自报告生成时的快照</span><a class="rd-control rd-primary" data-report-bug-source target="_blank" rel="noreferrer">在禅道查看 ${icon("external")}</a></footer></dialog>`;
  const reviewDialog = options.standalone && !options.preview ? `<dialog class="rd-bug-dialog rd-review-dialog" aria-labelledby="report-review-title"><form data-review-form><header><div><p data-review-bug-number></p><h2 id="report-review-title">报告评估</h2></div><button type="button" class="rd-control rd-icon-only" data-review-close aria-label="关闭评估">${icon("close")}</button></header><p class="rd-bug-full-title" data-review-title></p><label class="rd-review-field">评估结论<select name="decision"><option value="not-fixing">评估不解</option><option value="unreviewed">取消评估标记</option></select></label><label class="rd-review-field">评估原因<textarea name="reason" maxlength="2000" rows="4" placeholder="说明暂不解决的原因及风险"></textarea></label><p data-review-credit></p><label class="rd-review-confirm" hidden><input type="checkbox" name="invalidateSignature">撤销当前签发，保存后重新签发</label><p data-review-error role="alert"></p><footer><span>仅记录在本报告，不修改禅道</span><button type="submit" class="rd-control rd-primary" disabled>保存评估</button></footer></form></dialog>${renderReportSigning(report, options)}${renderRevisionDialogs()}` : "";
  const generatedAt = date(report.generatedAt);
  const chapters = [["conclusion", "一、", "测试结论"], ["risk", "二、", "风险及预警"], ["version", "三、", "版本内容"], ["scope", "四、", "回归范围"], ["bugs", "五、", "遗留缺陷"], ["compatibility", "六、", "兼容性测试"]] as const;
  const visibleChapters = chapters.filter(([key]) => (key !== "scope" || hasScope) && (key !== "compatibility" || hasCompatibility)).map(([key, , label], index) => [key, `${["一", "二", "三", "四", "五", "六"][index]}、`, label] as const);
  const nav = visibleChapters.map(([key, number, label], index) => `<a href="#report-${key}" data-report-nav="${key}" aria-label="${label}"${index ? "" : ' aria-current="location"'}><span>${number}</span>${label}</a>`).join("");
  const title = (number: string, text: string, detail: string) => `<header class="rd-chapter-heading"><h2><span>${number}、</span>${text}</h2><p>${detail}</p></header>`;
  return `<header class="rd-toolbar"><div class="rd-shell rd-toolbar-inner"><div class="rd-brand">${icon("document")}Quality lab<span class="rd-brand-sub">发布评审报告</span></div><div class="rd-actions"><div class="rd-themes" role="group" aria-label="报告外观"><button type="button" data-report-theme="light" aria-label="亮色模式" title="亮色模式" aria-pressed="false">${icon("sun")}</button><button type="button" data-report-theme="dark" aria-label="暗色模式" title="暗色模式" aria-pressed="false">${icon("moon")}</button></div>${options.standalone ? `<button type="button" class="rd-control rd-icon-only rd-print" data-report-action="print" aria-label="打印报告" title="打印报告">${icon("print")}</button>` : `<a class="rd-control rd-icon-only rd-print" href="/api/v1/test-reports/${id}/page" target="_blank" rel="noreferrer" aria-label="独立阅读与打印" title="独立阅读与打印">${icon("external")}</a>`}${downloads}</div></div></header>
<main class="rd-paper">
<div class="rd-reading-layout"><aside class="rd-sidebar"><div class="rd-sidebar-inner"><button class="rd-menu-toggle" type="button" data-report-menu aria-controls="report-navigation" aria-expanded="false">${icon("menu")}<span>目录</span><span data-report-current>测试结论</span>${icon("chevron")}</button><div class="rd-nav-panel" id="report-navigation"><div class="rd-nav-label">阅读目录</div><nav class="rd-toc" aria-label="报告目录">${nav}<a href="#report-fingerprint" data-report-nav="fingerprint" aria-label="报告归档">${icon("document")}报告归档</a></nav>${readingTools}<p class="rd-sidebar-note">正文生成时冻结<br>评估与签发单独留痕</p></div></div></aside><div class="rd-reading-content">
<div class="rd-shell"><div class="rd-context">${options.preview ? `<div class="rd-demo"><b>演示报告</b><span>示例数据 · 未执行真实测试 · 不作为上线依据</span></div>` : `<span>${h(doc.testType)} / 冻结报告</span>`}<span class="rd-archive-id">报告档案 <b>${h(report.id.slice(0, 8))}</b></span></div>
<div class="rd-cover rd-hero"><div class="rd-cover-copy"><div class="rd-eyebrow">${h(doc.testType)} / 版本评审</div><div class="rd-project-heading"><img class="rd-project-logo" src="${h(projectLogo(options))}" alt="" width="64" height="64"><h1>${h(doc.projectName)}</h1></div><h2 class="rd-cover-subtitle">${h(doc.reportTitle)}</h2><p class="rd-task">${h(doc.taskTitle)}</p>
<div class="rd-versions">${doc.clientVersions.map(version => { const [name, ...number] = version.split(" "); return `<div class="rd-version">${icon("phone")}<span>${h(name)}</span><strong>${h(number.join(" "))}</strong></div>`; }).join("") || '<span class="rd-empty">版本未提供</span>'}</div>
<a class="rd-start-reading" href="#report-conclusion" data-report-nav="conclusion">${options.preview ? "阅读测试结论" : "查看结论与签发"} ${icon("arrow")}</a>${hasScope || hasCompatibility ? `<div class="rd-scope-stats">${hasScope ? '<div class="rd-scope-stat"><strong>已配置</strong><span>回归范围</span></div>' : ""}${hasCompatibility ? `<div class="rd-scope-stat"><strong>${deviceCount}</strong><span>${matrixBased ? "兼容系统" : "配置机型"}</span></div><div class="rd-scope-stat"><strong>${groups.length}</strong><span>兼容平台</span></div>` : ""}</div>` : ""}</div>
<section class="rd-verdict" aria-label="发布建议" data-verdict="${h(model.conclusion.status)}"><div class="rd-verdict-top"><h2>发布建议</h2><span class="rd-snapshot-mark">冻结快照</span></div><h3 data-report-verdict>${report.approvalState === "signed" ? "已签发 · 测试通过" : report.approvalState === "returned" ? "已打回修订" : model.conclusion.status === "allowed-with-changes" ? "有条件发布" : h(reportStatusLabel(model.conclusion.status))}</h3><p class="rd-verdict-sub">${model.conclusion.status === "pending" ? "发布结论待风险复核与签发确认" : model.conclusion.status === "blocked" ? "存在发布阻塞，请核对评审意见" : total ? `仍有 ${total} 项遗留缺陷，需结合风险复核` : "本次快照无遗留缺陷，需结合风险复核"}</p>
<figure class="rd-distribution" aria-label="遗留缺陷优先级分布"><div class="rd-ring"><svg viewBox="0 0 168 168" aria-hidden="true"><g class="rd-ring-ticks" fill="none" stroke="currentColor" stroke-width=".7">${ticks}</g><circle cx="84" cy="84" r="64" fill="none" stroke="#3a443b" stroke-width="10"/><circle class="rd-ring-guide" cx="84" cy="84" r="53" fill="none" stroke="currentColor" stroke-width=".5"/>${arcs}</svg><div class="rd-ring-center"><strong data-report-ring-count>${total}</strong><span data-report-ring-label>遗留缺陷</span></div></div><figcaption class="rd-legend">${priorities.map(item => `<button type="button" data-report-priority="${item.key}" data-report-priority-jump data-report-priority-label="${item.label}" data-report-priority-count="${item.count}" aria-label="查看${item.label}遗留缺陷，${item.count}项" aria-pressed="false"${item.count ? "" : " disabled"}><span><i style="--swatch:${item.color}"></i>${item.label}</span><strong>${item.count}</strong>${icon("arrow")}</button>`).join("")}</figcaption></figure><p class="rd-chart-hint" data-report-enhancement>选择优先级，查看对应缺陷</p><div class="rd-verdict-foot"><span>${options.preview ? "示例结论，未实际评审" : "发布结论以签发评审为准"}</span><a href="#report-bugs" data-report-nav="bugs">查看缺陷 ${icon("arrow")}</a></div></section></div></div>

<div class="rd-shell"><dl class="rd-people"><div><dt>测试主责</dt><dd>${h(doc.owner)}</dd></div><div><dt>测试支撑</dt><dd>${h(doc.testSupports.join("、") || "未配置")}</dd></div><div><dt>相关人员</dt><dd>${h(doc.developers.join("、") || "未配置")}</dd></div><div><dt>报告冻结时间 · 北京时间</dt><dd>${h(generatedAt)}</dd></div></dl>
<section id="report-conclusion" data-report-section="conclusion" tabindex="-1" class="rd-chapter">${title("一", "测试结论", options.preview ? h(reportStatusLabel(model.conclusion.status)) : reportApprovalLabel(report.approvalState))}<div class="rd-conclusion-body"><p>${h(model.conclusion.reviewText || "尚未提供评审意见")}</p>${model.conclusion.gateReasons.length ? `<ul class="rd-gates">${model.conclusion.gateReasons.map(reason => `<li>${h(reason)}</li>`).join("")}</ul>` : ""}</div>${!options.preview ? `<div class="rd-signoff" data-report-approval>${renderReportApproval(report)}</div><div class="rd-feedback-row"><div class="rd-report-feedback" data-report-feedback role="status"></div>${options.standalone ? '<button type="button" class="rd-control" data-report-reload hidden>重新读取</button>' : ""}</div>` : ""}</section>
<section id="report-risk" data-report-section="risk" tabindex="-1" class="rd-chapter">${title("二", "风险及预警", "发布前需重点核对")}
<div class="rd-risk-list">${model.risks.length ? model.risks.map((risk, index) => `<article class="rd-risk-lead"><span class="rd-risk-index">${index + 1}</span><p>${h(risk)}</p></article>`).join("") : '<p class="rd-empty">未提供风险评估</p>'}</div></section>
<section id="report-version" data-report-section="version" tabindex="-1" class="rd-chapter">${title("三", "本次版本内容", `${model.versionContents.length} 项版本内容`)}<ol class="rd-changes">${model.versionContents.map((item, index) => `<li><span class="rd-change-index">${index + 1}</span><div><h3>${h(item.title)}</h3><small>内容来源 / ${item.source === "requirements" ? "需求说明" : "人工补充"}</small></div><span class="rd-change-result"><i></i>${h(item.conclusion || "待补充")}</span></li>`).join("")}</ol></section>
${hasScope ? `<section id="report-scope" data-report-section="scope" tabindex="-1" class="rd-chapter">${title("四", "通用回归范围", "项目配置 · 生成时冻结")}<div class="rd-regression-text">${h(scopeText || "未配置通用回归范围")}</div></section>` : ""}
<section id="report-bugs" data-report-section="bugs" tabindex="-1" class="rd-chapter">${title(hasScope ? "五" : "四", "遗留缺陷", `${total} 项未解决`)}${bugFilters}<div class="rd-table-wrap rd-defects" role="region" aria-label="遗留缺陷列表" tabindex="0"><table><thead><tr><th>编号 / 问题描述</th><th>优先级</th><th>负责人</th><th>禅道状态</th><th>报告评估</th></tr></thead><tbody>${sortedReportBugs(model.bugs).map(bug => `<tr data-report-bug-row="${priorityKey(bug.priority)}"><td><div class="rd-bug-line">${externalLink(bug.url) ? `<a href="${externalLink(bug.url)}" target="_blank" rel="noreferrer">#${h(bug.id)}${icon("external")}</a>` : `<span class="rd-bug-id">#${h(bug.id)}</span>`}<button type="button" class="rd-bug-text" data-report-bug="${h(bug.id)}" data-bug-priority="${h([1, 2, 3, 4].includes(bug.priority) ? `P${bug.priority}` : "未分级")}" data-bug-owner="${h(bug.owner || "未分配")}" data-bug-status="${h(reportStatusLabel(bug.status))}" data-bug-url="${externalLink(bug.url) ?? ""}" aria-haspopup="dialog" title="${h(bug.title)}">${h(bug.title)}</button></div></td><td><span class="rd-priority" data-priority="${h(bug.priority)}">${[1, 2, 3, 4].includes(bug.priority) ? `P${h(bug.priority)}` : "未分级"}</span></td><td title="${h(bug.owner || "未分配")}">${h(bug.owner || "未分配")}</td><td><span class="rd-state">${h(reportStatusLabel(bug.status))}</span></td><td data-assessment="${bug.id}">${renderReportBugAssessment(report, bug.id)}</td></tr>`).join("") || '<tr><td colspan="5" class="rd-empty">无遗留缺陷</td></tr>'}</tbody></table></div><p class="rd-footnote">缺陷数据在生成时冻结<span data-report-enhancement>；点击标题查看完整详情</span></p></section>
${hasCompatibility ? `<section id="report-compatibility" data-report-section="compatibility" tabindex="-1" class="rd-chapter">${title(hasScope ? "六" : "五", "兼容性与适配", `${groups.length} 个平台 · ${deviceCount} ${matrixBased ? "个系统版本" : "款配置机型"}`)}<div class="rd-compatibility-groups">${groups.map(group => {
  const table = compatibilityTable(group);
  const fallback = icon(["windows", "macos", "server"].includes(group.platform) ? "desktop" : "phone");
  const systems = group.systems ? `<ul class="rd-system-list" aria-label="${h(group.label)} 兼容系统">${group.systems.map(system => `<li class="rd-system-card"><span class="rd-system-logo">${fallback}<img data-report-system-logo="${h(system.systemId)}" data-report-system-version="${h(system.version)}" data-report-system-platform="${h(system.platform)}" alt="" width="36" height="36" hidden></span><span class="rd-system-copy"><small>${h(system.system)}</small><strong>${h(system.version)}</strong></span></li>`).join("")}</ul>` : `<div class="rd-table-wrap rd-devices" role="region" aria-label="${h(group.label)} 兼容机型" tabindex="0"><table><thead><tr>${table.headers.map(value => `<th>${h(value)}</th>`).join("")}</tr></thead><tbody>${table.rows.map(row => `<tr>${row.map(value => `<td>${h(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  return `<article class="rd-compatibility-group" data-report-platform="${h(group.platform)}"><header class="rd-compatibility-heading"><div class="rd-platform-name"><span class="rd-platform-logo">${fallback}<img data-report-platform-logo="${h(group.platform)}" alt="" width="28" height="28" hidden></span><div><h3>${h(group.label)}</h3><span>${table.summary}</span></div></div><div class="rd-platform-results">${group.targets.map(target => `<span title="${h(target.name)}">${group.targets.length > 1 ? `${h(target.name)} · ` : ""}${h(reportStatusLabel(target.progress))}${target.status === "blocked" ? " · 阻塞" : ""}</span>`).join("")}</div></header>${systems}</article>`;
}).join("")}</div><p class="rd-footnote">${matrixBased ? "系统清单来自测试方案已选兼容矩阵" : "机型清单来自生成时的配置"}，仅表示测试范围；实际验证结果以执行证据为准</p></section>` : ""}
${model.dataQualityWarnings.length ? `<details class="rd-disclosure"><summary>数据范围与限制 <span>${model.dataQualityWarnings.length} 项说明 ${icon("chevron")}</span></summary><ul>${model.dataQualityWarnings.map(item => `<li>${h(item)}</li>`).join("")}</ul></details>` : ""}
<section id="report-fingerprint" data-report-section="fingerprint" tabindex="-1" class="rd-archive"><div><h2>报告归档</h2><p>标识这一刻的报告内容<br>内容摘要，尚未提供签名验真</p></div><div><div class="rd-fingerprint"><div class="rd-hash"><span>SHA-256 / 内容指纹</span><code data-report-fingerprint>${h(report.fingerprint)}</code></div><button type="button" class="rd-control rd-icon-only" data-report-action="copy" aria-label="复制指纹" title="复制指纹">${icon("copy")}</button></div><div class="rd-archive-meta"><span>报告编号 / ${h(report.id)}</span><span>规则集 / ${h(report.ruleSetId)} · v${h(doc.ruleSetVersion)}</span><span>模板 / ${h(report.templateId)}</span></div></div></section>
<footer class="rd-footer"><span>Quality lab / ${h(doc.projectName)} · 测试报告</span><a href="#" data-report-action="top">回到顶部 ${icon("up")}</a></footer></div></div></div></main>${bugDialog}${reviewDialog}<div class="rd-live" role="status" aria-live="polite"></div>`;
}
