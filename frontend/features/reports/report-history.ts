import type { ReportVersionEntry } from "../../../src/test-reports/types.js";
import { renderReportHistory } from "../../../src/test-reports/view/history.js";
import { requestJson } from "../../shared/api.js";

/** One history dialog serves the task workspace and standalone report reader. */
export function mountReportHistory(root: HTMLElement, signal: AbortSignal): void {
  const trigger = root.querySelector<HTMLButtonElement>("[data-report-history-open]");
  const dialog = root.querySelector<HTMLDialogElement>(".rd-history-dialog");
  if (!trigger || !dialog) return;
  const records = dialog.querySelector<HTMLElement>("[data-report-history-records]")!;
  const feedback = dialog.querySelector<HTMLElement>("[data-report-history-feedback]")!;
  const retry = dialog.querySelector<HTMLButtonElement>("[data-report-history-retry]")!;
  const candidateId = root.dataset.workspaceTask;
  const workspace = candidateId ? { candidateId, unsaved: root.dataset.workspaceUnsaved === "true" } : undefined;
  const endpoint = workspace ? `/api/v1/test-reports/workspace/history?${new URLSearchParams({ candidateId: workspace.candidateId })}`
    : `/api/v1/test-reports/${encodeURIComponent(root.dataset.reportId!)}/versions`;
  let request: AbortController | undefined;
  const blocked = () => [root.dataset.reportEditing, root.dataset.reportMutating, root.dataset.reportGenerating].includes("true");
  const controls = () => { trigger.disabled = blocked(); };
  const read = async () => {
    request?.abort();
    const current = new AbortController();
    request = current;
    records.replaceChildren();
    records.setAttribute("aria-busy", "true");
    feedback.textContent = "正在读取报告记录…";
    retry.hidden = true;
    try {
      const entries = await requestJson<ReportVersionEntry[]>(endpoint, { signal: AbortSignal.any([signal, current.signal]) });
      if (current.signal.aborted || signal.aborted || !dialog.open) return;
      records.innerHTML = renderReportHistory(entries, root.dataset.reportId, workspace);
      records.scrollTop = 0;
      feedback.textContent = entries.length ? `${entries.length} 条记录` : "";
    } catch {
      if (current.signal.aborted || signal.aborted) return;
      feedback.textContent = "报告记录暂时无法读取";
      retry.hidden = false;
    } finally {
      if (!current.signal.aborted && !signal.aborted) records.removeAttribute("aria-busy");
    }
  };
  trigger.addEventListener("click", () => {
    if (blocked()) return;
    dialog.showModal();
    void read();
  }, { signal });
  retry.addEventListener("click", () => void read(), { signal });
  dialog.querySelector("[data-report-history-close]")!.addEventListener("click", () => dialog.close(), { signal });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  }, { signal });
  dialog.addEventListener("close", () => { request?.abort(); trigger.focus({ preventScroll: true }); }, { signal });
  root.addEventListener("report-editing", controls, { signal });
  root.addEventListener("report-mutating", controls, { signal });
  signal.addEventListener("abort", () => { request?.abort(); dialog.close(); }, { once: true });
  controls();
}
