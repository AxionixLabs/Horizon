/** Local exploration of the frozen defect list. No data is fetched or changed. */
export function mountReportDefects(root: HTMLElement, signal: AbortSignal, navigate: (id: string) => void, refresh: () => void): void {
  const rows = [...root.querySelectorAll<HTMLTableRowElement>("[data-report-bug-row]")];
  const filters = [...root.querySelectorAll<HTMLButtonElement>("[data-report-priority]")];
  const legend = root.querySelector<HTMLElement>(".rd-legend");
  const arcs = [...root.querySelectorAll<SVGElement>("[data-report-arc]")];
  const ringCount = root.querySelector<HTMLElement>("[data-report-ring-count]");
  const ringLabel = root.querySelector<HTMLElement>("[data-report-ring-label]");
  const counter = root.querySelector<HTMLElement>("[data-report-filter-count]");
  const dialog = root.querySelector<HTMLDialogElement>(".rd-bug-dialog");
  let selected = "all";
  const highlight = (key: string) => {
    const item = filters.find(button => button.hasAttribute("data-report-priority-jump") && button.dataset.reportPriority === key);
    arcs.forEach(arc => { arc.dataset.dimmed = String(key !== "all" && arc.dataset.reportArc !== key); });
    if (ringCount) ringCount.textContent = item?.dataset.reportPriorityCount ?? String(rows.length);
    if (ringLabel) ringLabel.textContent = item ? `${item.dataset.reportPriorityLabel} 缺陷` : "遗留缺陷";
  };
  const filter = (key: string) => {
    if (!filters.some(button => button.dataset.reportPriority === key && !button.disabled)) return;
    selected = key;
    let visible = 0;
    rows.forEach(row => { row.hidden = key !== "all" && row.dataset.reportBugRow !== key; if (!row.hidden) visible++; });
    filters.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.reportPriority === key)));
    const name = key === "unclassified" ? "未分级" : `P${key}`;
    if (counter) counter.textContent = key === "all" ? `显示全部 ${rows.length} 项` : `${name} · ${visible} 项 / 共 ${rows.length} 项`;
    highlight(key);
    refresh();
  };
  const preview = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("[data-report-priority]");
    if (button && !button.disabled) highlight(button.dataset.reportPriority!);
  };
  legend?.addEventListener("pointerover", preview, { signal });
  legend?.addEventListener("focusin", preview, { signal });
  legend?.addEventListener("pointerleave", () => highlight(selected), { signal });
  legend?.addEventListener("focusout", event => { if (!(event.relatedTarget instanceof Node) || !legend.contains(event.relatedTarget)) highlight(selected); }, { signal });
  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("[data-report-priority]");
    if (button && !button.disabled) {
      filter(button.dataset.reportPriority!);
      if (button.hasAttribute("data-report-priority-jump")) navigate("bugs");
      return;
    }
    const bug = event.target.closest<HTMLButtonElement>("[data-report-bug]");
    if (bug && dialog) {
      const values = { id: `#${bug.dataset.reportBug}`, title: bug.textContent ?? "", priority: bug.dataset.bugPriority, owner: bug.dataset.bugOwner, status: bug.dataset.bugStatus };
      for (const [field, value] of Object.entries(values)) {
        const target = dialog.querySelector<HTMLElement>(`[data-report-bug-${field}]`);
        if (target) target.textContent = value ?? "";
      }
      const source = dialog.querySelector<HTMLAnchorElement>("[data-report-bug-source]");
      if (source) { source.hidden = !bug.dataset.bugUrl; if (bug.dataset.bugUrl) source.href = bug.dataset.bugUrl; else source.removeAttribute("href"); }
      dialog.showModal();
    }
    if (event.target.closest('[data-report-action="close-bug"]')) dialog?.close();
  }, { signal });
  dialog?.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  }, { signal });
  // Print always contains the complete frozen list, even after filtering on screen.
  window.addEventListener("beforeprint", () => { rows.forEach(row => { row.hidden = false; }); highlight("all"); dialog?.close(); }, { signal });
  window.addEventListener("afterprint", () => filter(selected), { signal });
  signal.addEventListener("abort", () => dialog?.close(), { once: true });
}
