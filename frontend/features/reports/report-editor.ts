import type { ReportContentInput, TestReport } from "../../../src/test-reports/types.js";
import { editableReportContent, parseReportContent, reportSourceBugs } from "../../../src/test-reports/content.js";
import { reportHtml as h } from "../../../src/test-reports/html.js";
import { sortedReportBugs, reportStatusLabel } from "../../../src/test-reports/presentation.js";
import { preserveReportPosition } from "./report-position.js";

const addIcon = '<svg class="rd-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 2v12M2 8h12"/></svg>';
const removeIcon = '<svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>';
const removeButton = (attribute: string, label: string) => `<button type="button" class="rd-control rd-icon-only rd-inline-remove" ${attribute} aria-label="${label}" title="${label}">${removeIcon}</button>`;
const textarea = (name: string, label: string, text: string, max: number, required = false) => `<textarea class="rd-inline-input" form="report-content-form" name="${name}" aria-label="${label}" placeholder="${label}" maxlength="${max}" rows="1"${required ? " required" : ""}>${h(text)}</textarea>`;

export function mountReportEditor(root: HTMLElement, signal: AbortSignal, save: (input: ReportContentInput) => Promise<boolean>, changed: () => void) {
  const dock = root.querySelector<HTMLElement>(".rd-edit-dock")!;
  const form = dock.querySelector<HTMLFormElement>("form")!;
  const status = form.querySelector<HTMLElement>("[data-content-status]")!;
  const errorMessage = dock.querySelector<HTMLElement>("[data-content-error]")!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const saveLabel = submit.querySelector<HTMLElement>("[data-content-save-label]")!;
  const cancel = form.querySelector<HTMLButtonElement>("[data-content-close]")!;
  const discard = form.querySelector<HTMLButtonElement>("[data-content-discard]")!;
  const undo = form.querySelector<HTMLButtonElement>("[data-content-undo]")!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
  let revision = 0, initial = "", busy = false, enabled = false, editing = false, confirming = false;
  let source: TestReport["model"]["bugs"] = [], included = new Set<number>();
  let versions: HTMLElement, risks: HTMLElement, bugs: HTMLElement;
  let versionCount: HTMLElement;
  const restore: Array<() => void> = [];
  const removed: Array<{ row: HTMLElement; parent: HTMLElement; next: ChildNode | null }> = [];
  const value = (): ReportContentInput => ({ expectedRevision: revision, reportTitle: field("reportTitle").value,
    conclusion: field("conclusion").value,
    risks: [...risks.querySelectorAll<HTMLTextAreaElement>("textarea")].map(input => input.value.trim()).filter(Boolean),
    regressionScopeText: field("regressionScopeText").value,
    versionContents: [...versions.querySelectorAll<HTMLElement>(".rd-editor-version")].map(row => ({
      title: row.querySelector<HTMLTextAreaElement>("textarea")!.value,
    })), bugIds: source.filter(bug => included.has(bug.id)).map(bug => bug.id) });
  const dirty = () => editing && JSON.stringify(value()) !== initial;
  const error = (message: string) => { errorMessage.textContent = message; errorMessage.hidden = false; };
  const clearError = () => { errorMessage.textContent = ""; errorMessage.hidden = true; };
  const updateDock = () => {
    const modified = dirty();
    status.textContent = confirming ? "放弃修改？" : busy ? "保存中…" : modified ? "未保存" : "编辑中";
    dock.dataset.dirty = String(modified); dock.dataset.confirmDiscard = String(confirming);
    status.parentElement!.title = status.textContent;
    cancel.textContent = confirming ? "继续编辑" : "取消";
    discard.hidden = !confirming; submit.hidden = confirming;
    undo.disabled = busy || !enabled || confirming || !removed.length;
    saveLabel.textContent = busy ? "保存中…" : "保存";
  };
  const positionDock = () => {
    if (!editing) return;
    const rect = root.querySelector(".rd-reading-content")!.getBoundingClientRect();
    dock.style.setProperty("--edit-center", `${rect.left + rect.width / 2}px`);
    dock.style.setProperty("--edit-width", `${Math.min(880, rect.width)}px`);
  };
  const sizing = new ResizeObserver(positionDock);
  const resize = (input: HTMLTextAreaElement) => { input.style.height = "auto"; input.style.height = `${input.scrollHeight}px`; };
  const fit = () => root.querySelectorAll<HTMLTextAreaElement>(".rd-inline-editor textarea").forEach(resize);
  const preservePosition = (action: () => void) => preserveReportPosition(root, action);
  const insert = (target: HTMLElement, html: string, replace = true) => {
    const wrapper = document.createElement("div"); wrapper.className = "rd-inline-editor"; wrapper.innerHTML = html;
    const height = target.getBoundingClientRect().height, hidden = target.hidden;
    if (replace) { target.hidden = true; target.dataset.inlineOriginal = "true"; wrapper.style.minHeight = `${height}px`; target.after(wrapper); }
    else target.append(wrapper);
    restore.push(() => { wrapper.remove(); target.hidden = hidden; delete target.dataset.inlineOriginal; });
    return wrapper;
  };
  const versionRow = (title: string) => `<div class="rd-editor-version"><span class="rd-inline-index" aria-hidden="true"></span>${textarea("versionTitle", "版本内容", title, 10000, true)}${removeButton("data-content-remove-version", "删除本项版本内容")}</div>`;
  const riskRow = (text: string) => `<div class="rd-inline-risk"><span class="rd-inline-index" aria-hidden="true"></span>${textarea("risk", "风险及预警", text, 2000)}${removeButton("data-content-remove-risk", "删除本项风险")}</div>`;
  const updateBugs = () => {
    const count = root.querySelector<HTMLElement>("[data-content-bug-count]")!;
    count.textContent = `${included.size} / ${source.length}`;
    count.setAttribute("aria-label", `保留 ${included.size} 项，共 ${source.length} 项`);
    bugs.querySelectorAll<HTMLElement>("[data-content-bug-row]").forEach(row => {
      const keep = included.has(Number(row.dataset.contentBugRow));
      row.classList.toggle("is-excluded", !keep);
      const button = row.querySelector<HTMLButtonElement>("[data-content-toggle-bug]")!;
      button.textContent = keep ? "删除" : "恢复";
      button.setAttribute("aria-label", `${keep ? "删除" : "恢复"}缺陷 #${row.dataset.contentBugRow}`);
    });
  };
  const finish = () => {
    preservePosition(() => { restore.splice(0).reverse().forEach(undo => undo()); editing = false; dock.hidden = true; delete root.dataset.reportEditing; });
    sizing.disconnect(); removed.length = 0; confirming = false; changed();
    root.dispatchEvent(new Event("report-editing"));
    root.querySelector<HTMLButtonElement>("[data-report-edit]")?.focus({ preventScroll: true });
  };
  const close = () => {
    if (busy) return;
    if (confirming) { confirming = false; updateDock(); return; }
    if (!dirty()) { finish(); return; }
    confirming = true; clearError(); updateDock(); cancel.focus({ preventScroll: true });
  };
  const update = (report: TestReport | undefined, available: boolean, saving: boolean) => {
    busy = saving;
    if (!editing) return;
    const stale = revision !== (report?.reviewRevision ?? 0);
    enabled = available && !stale;
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(".rd-inline-editor input,.rd-inline-editor textarea").forEach(control => { control.readOnly = !enabled || busy; });
    root.querySelectorAll<HTMLButtonElement>(".rd-inline-editor button,.rd-edit-dock button").forEach(control => {
      control.disabled = control.hasAttribute("data-content-close") || control.hasAttribute("data-content-discard") ? busy : !enabled || busy;
    });
    updateDock();
    form.setAttribute("aria-busy", String(busy));
    if (!busy && (stale || !available)) error(stale ? "报告已变化，当前修改已保留，请取消后重新编辑" : report?.signingBlockedReason || "暂时无法保存，当前修改已保留");
  };
  const open = (report: TestReport, focusBugs = false) => {
    if (editing) return;
    revision = report.reviewRevision ?? 0; source = reportSourceBugs(report);
    const content = editableReportContent(report); included = new Set(content.bugIds);
    preservePosition(() => {
      insert(root.querySelector<HTMLElement>(".rd-cover-subtitle")!, textarea("reportTitle", "报告标题", content.reportTitle, 300, true)).classList.add("rd-inline-title");
      insert(root.querySelector<HTMLElement>(".rd-conclusion-body > p")!, textarea("conclusion", "测试结论", content.conclusion, 10000, true));
      const riskEditor = insert(root.querySelector<HTMLElement>(".rd-risk-list")!, `<div data-content-risks>${content.risks.map(riskRow).join("")}</div><button type="button" class="rd-inline-add" data-content-add-risk aria-label="新增风险">${addIcon}<span>新增风险</span></button>`);
      risks = riskEditor.querySelector("[data-content-risks]")!;
      const versionSources = root.querySelector<HTMLElement>(".rd-requirement-sources");
      const versionEditor = insert(versionSources ?? root.querySelector<HTMLElement>("#report-version")!, `${versionSources ? "" : '<h3 class="rd-inline-scope-title">版本内容</h3>'}<div data-content-versions>${content.versionContents.map(row => versionRow(row.title)).join("")}</div><button type="button" class="rd-inline-add" data-content-add-version aria-label="新增内容">${addIcon}<span>新增内容</span></button>`, Boolean(versionSources));
      versions = versionEditor.querySelector("[data-content-versions]")!;
      versionCount = root.querySelector<HTMLElement>("#report-version .rd-chapter-heading > p")!;
      const versionHeading = root.querySelector<HTMLElement>("#report-version .rd-chapter-heading");
      let createdVersionCount = false;
      if (!versionCount && versionHeading) {
        versionCount = document.createElement("p");
        versionHeading.append(versionCount);
        createdVersionCount = true;
      }
      const originalCount = versionCount?.textContent ?? "";
      restore.push(() => {
        if (createdVersionCount) versionCount?.remove();
        else if (versionCount) versionCount.textContent = originalCount;
      });
      const scope = root.querySelector<HTMLElement>(".rd-regression-text");
      insert(scope ?? root.querySelector<HTMLElement>("#report-version")!, `${scope ? "" : '<h3 class="rd-inline-scope-title">通用回归范围</h3>'}${textarea("regressionScopeText", "通用回归范围", content.regressionScopeText, 50000)}`, Boolean(scope));
      bugs = insert(root.querySelector<HTMLElement>(".rd-defects")!, `<div class="rd-inline-bug-heading"><span data-content-bug-count></span></div><div class="rd-inline-bugs">${sortedReportBugs(source).map(bug => `<div class="rd-editor-bug" data-content-bug-row="${bug.id}"><span class="rd-inline-bug-id">#${bug.id}</span><span class="rd-editor-bug-title" title="${h(bug.title)}">${h(bug.title)}</span><span>${[1, 2, 3, 4].includes(bug.priority) ? `P${bug.priority}` : "—"}</span><span class="rd-inline-bug-owner" title="${h(bug.owner || "未分配")}">${h(bug.owner || "未分配")}</span><span class="rd-inline-bug-state">${h(reportStatusLabel(bug.status))}</span><button type="button" class="rd-control" data-content-toggle-bug="${bug.id}"></button></div>`).join("") || '<p class="rd-empty">无遗留缺陷</p>'}</div>`);
      const count = bugs.querySelector<HTMLElement>("[data-content-bug-count]")!;
      const meta = root.querySelector<HTMLElement>("#report-bugs .rd-chapter-heading > p")!;
      const original = meta.textContent;
      meta.replaceChildren(count); bugs.querySelector(".rd-inline-bug-heading")!.remove(); bugs.style.minHeight = "0";
      restore.push(() => { meta.textContent = original; });
      editing = true; dock.hidden = false; root.dataset.reportEditing = "true"; fit(); updateBugs();
    });
    initial = JSON.stringify(value()); confirming = false; removed.length = 0; clearError(); positionDock();
    sizing.observe(root.querySelector(".rd-reading-content")!);
    update(report, true, false); root.dispatchEvent(new Event("report-editing"));
    if (focusBugs) { bugs.scrollIntoView({ block: "center", behavior: "instant" }); bugs.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }
    else field("conclusion").focus({ preventScroll: true });
  };
  root.addEventListener("input", event => {
    if (!editing || !(event.target instanceof Element) || !event.target.closest(".rd-inline-editor")) return;
    if (event.target instanceof HTMLTextAreaElement) resize(event.target);
    if (enabled && !busy) { confirming = false; clearError(); updateDock(); }
  }, { signal });
  root.addEventListener("click", event => {
    if (!editing || !(event.target instanceof Element)) return;
    if (event.target.closest("[data-content-close]")) { close(); return; }
    if (event.target.closest("[data-content-discard]")) { if (confirming && !busy) finish(); return; }
    if (event.target.closest("[data-content-undo]")) {
      if (!enabled || busy || confirming) return;
      const last = removed.pop();
      if (last) {
        last.parent.insertBefore(last.row, last.next?.parentNode === last.parent ? last.next : null);
        fit(); versionCount.textContent = `${versions.children.length} 项版本内容`;
        last.row.querySelector("textarea")?.focus(); clearError(); updateDock();
      }
      return;
    }
    if (!enabled || busy || !event.target.closest(".rd-inline-editor")) return;
    confirming = false;
    const toggle = event.target.closest<HTMLElement>("[data-content-toggle-bug]");
    if (toggle) { const id = Number(toggle.dataset.contentToggleBug); if (included.has(id)) included.delete(id); else included.add(id); updateBugs(); }
    if (event.target.closest("[data-content-add-version]") && versions.children.length < 100) {
      versions.insertAdjacentHTML("beforeend", versionRow("")); fit(); versions.lastElementChild?.querySelector("textarea")?.focus();
    }
    if (event.target.closest("[data-content-add-risk]") && risks.children.length < 100) {
      risks.insertAdjacentHTML("beforeend", riskRow("")); fit(); risks.lastElementChild?.querySelector("textarea")?.focus();
    }
    const row = event.target.closest("[data-content-remove-version],[data-content-remove-risk]")?.closest<HTMLElement>(".rd-editor-version,.rd-inline-risk");
    if (row) {
      const parent = row.parentElement!;
      removed.push({ row, parent, next: row.nextSibling });
      const focus = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      const nextControl = focus?.querySelector<HTMLTextAreaElement>("textarea") ?? parent.parentElement?.querySelector<HTMLButtonElement>(".rd-inline-add");
      nextControl?.focus({ preventScroll: true });
    }
    versionCount.textContent = `${versions.children.length} 项版本内容`;
    clearError(); updateDock();
  }, { signal });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!editing || !enabled || busy || confirming || !form.reportValidity()) return;
    let content: ReportContentInput;
    try { content = parseReportContent(value()); } catch (cause) { error(cause instanceof Error ? cause.message : "请检查正文内容"); return; }
    clearError();
    void save(content).then(saved => { if (saved && !signal.aborted) finish(); });
  }, { signal });
  root.addEventListener("keydown", event => {
    if (editing && confirming && event.key === "Escape") { event.preventDefault(); confirming = false; updateDock(); cancel.focus({ preventScroll: true }); }
    if (editing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); if (!busy && !confirming) form.requestSubmit(); }
  }, { signal });
  window.addEventListener("resize", () => { if (editing) { fit(); positionDock(); } }, { signal });
  signal.addEventListener("abort", () => sizing.disconnect(), { once: true });
  return { open, update, dirty, active: () => editing, error };
}
