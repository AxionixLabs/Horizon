import type { ReportContentInput, TestReport } from "../../../src/test-reports/types.js";
import { editableReportContent, parseReportContent, reportSourceBugs } from "../../../src/test-reports/content.js";
import { reportHtml } from "../../../src/test-reports/document.js";
import { sortedReportBugs } from "../../../src/test-reports/presentation.js";

export function mountReportEditor(root: HTMLElement, save: (input: ReportContentInput) => Promise<boolean>) {
  const dialog = root.querySelector<HTMLDialogElement>(".rd-editor-dialog")!;
  const form = dialog.querySelector<HTMLFormElement>("form")!;
  const versions = form.querySelector<HTMLElement>("[data-content-versions]")!;
  const bugs = form.querySelector<HTMLElement>("[data-content-bugs]")!;
  const error = form.querySelector<HTMLElement>("[data-content-error]")!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
  let revision = 0, initial = "", busy = false, enabled = false;
  let source: TestReport["model"]["bugs"] = [], included = new Set<number>();
  const value = (): ReportContentInput => ({ expectedRevision: revision, reportTitle: field("reportTitle").value,
    conclusion: field("conclusion").value, risks: field("risks").value.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    regressionScopeText: field("regressionScopeText").value,
    versionContents: [...versions.querySelectorAll<HTMLElement>(".rd-editor-version")].map(row => ({
      title: row.querySelector<HTMLTextAreaElement>("textarea")!.value, conclusion: row.querySelector<HTMLInputElement>("input")!.value,
    })), bugIds: source.filter(bug => included.has(bug.id)).map(bug => bug.id) });
  const dirty = () => dialog.open && JSON.stringify(value()) !== initial;
  const versionRow = (title: string, conclusion: string) => `<div class="rd-editor-version"><label class="rd-review-field">版本内容<textarea rows="2" maxlength="10000" required>${reportHtml(title)}</textarea></label><label class="rd-review-field">结果说明<input maxlength="2000" value="${reportHtml(conclusion)}"></label><button type="button" class="rd-control" data-content-remove-version aria-label="删除本项版本内容">删除</button></div>`;
  const updateBugs = () => {
    form.querySelector<HTMLElement>("[data-content-bug-count]")!.textContent = `保留 ${included.size} / ${source.length} 项`;
    bugs.querySelectorAll<HTMLElement>("[data-content-bug-row]").forEach(row => {
      const keep = included.has(Number(row.dataset.contentBugRow));
      row.classList.toggle("is-excluded", !keep);
      const button = row.querySelector<HTMLButtonElement>("button")!;
      button.textContent = keep ? "删除" : "恢复";
      button.setAttribute("aria-label", `${keep ? "删除" : "恢复"}缺陷 #${row.dataset.contentBugRow}`);
    });
  };
  const close = () => {
    if (!busy && (!dirty() || window.confirm("放弃未保存的正文修正？"))) dialog.close();
  };
  const update = (report: TestReport | undefined, available: boolean, saving: boolean) => {
    busy = saving;
    const stale = revision !== (report?.reviewRevision ?? 0);
    enabled = available && !stale;
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>("input,textarea,button").forEach(control => {
      control.disabled = control.hasAttribute("data-content-close") ? busy : !enabled || busy;
    });
    submit.textContent = busy ? "正在保存…" : "保存修正";
    form.setAttribute("aria-busy", String(busy));
    if (dialog.open && !busy && (stale || !available)) error.textContent = stale
      ? "报告内容或状态已变化。当前输入已保留，请关闭后重新确认。"
      : report?.signingBlockedReason || "当前无法修改，请稍后重试。输入已保留。";
  };
  const open = (report: TestReport, focusBugs = false) => {
    revision = report.reviewRevision ?? 0;
    source = reportSourceBugs(report);
    const content = editableReportContent(report);
    included = new Set(content.bugIds);
    field("reportTitle").value = content.reportTitle;
    field("conclusion").value = content.conclusion;
    field("risks").value = content.risks.join("\n");
    field("regressionScopeText").value = content.regressionScopeText;
    versions.innerHTML = content.versionContents.map(row => versionRow(row.title, row.conclusion)).join("");
    bugs.innerHTML = sortedReportBugs(source).map(bug => `<div class="rd-editor-bug" data-content-bug-row="${bug.id}"><span>#${bug.id}</span><span class="rd-editor-bug-title" title="${reportHtml(bug.title)}">${reportHtml(bug.title)}</span><span>${[1, 2, 3, 4].includes(bug.priority) ? `P${bug.priority}` : "—"}</span><button type="button" class="rd-control" data-content-toggle-bug="${bug.id}"></button></div>`).join("") || '<p class="rd-empty">无遗留缺陷</p>';
    updateBugs(); initial = JSON.stringify(value()); error.textContent = "";
    update(report, true, false); dialog.showModal();
    if (focusBugs) bugs.scrollIntoView({ block: "center" });
    else form.querySelector<HTMLElement>(".rd-editor-body")!.scrollTop = 0;
  };
  form.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-content-close]")) close();
    if (!enabled || busy) return;
    const toggle = event.target.closest<HTMLElement>("[data-content-toggle-bug]");
    if (toggle) { const id = Number(toggle.dataset.contentToggleBug); if (included.has(id)) included.delete(id); else included.add(id); updateBugs(); }
    if (event.target.closest("[data-content-add-version]") && versions.children.length < 100) {
      versions.insertAdjacentHTML("beforeend", versionRow("", "")); versions.lastElementChild?.querySelector("textarea")?.focus();
    }
    event.target.closest("[data-content-remove-version]")?.closest(".rd-editor-version")?.remove();
  });
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("click", event => {
    const rect = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) close();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!enabled || busy || !form.reportValidity()) return;
    let content: ReportContentInput;
    try { content = parseReportContent(value()); } catch (cause) { error.textContent = cause instanceof Error ? cause.message : "请检查正文内容"; return; }
    error.textContent = "";
    void save(content).then(saved => {
      if (saved) { dialog.close(); root.querySelector<HTMLButtonElement>("[data-report-edit]")?.focus({ preventScroll: true }); }
    });
  });
  return { open, update, dirty, error: (message: string) => { error.textContent = message; } };
}
