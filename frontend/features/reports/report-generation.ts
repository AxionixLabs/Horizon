import { PLATFORM_BRAND } from "../../../src/branding.js";
const receiptKey = "report-generation-receipt";
const minimumDuration = 5000;

/** A receipt belongs to one navigation, never to every subsequent reload of a report. */
export function showGenerationReceipt(root: HTMLElement): void {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(receiptKey) || "null");
    sessionStorage.removeItem(receiptKey);
    if (!value || typeof value !== "object") return;
    const receipt = value as Record<string, unknown>;
    if (receipt.id !== root.dataset.reportId || typeof receipt.at !== "number" || Date.now() - receipt.at > 60000) return;
    const mark = root.querySelector<HTMLElement>(".rd-snapshot-mark");
    if (mark && typeof receipt.fresh === "boolean") {
      mark.textContent = typeof receipt.version === "number" ? `第 ${receipt.version} 版 · ${receipt.fresh ? "新生成" : "已复用"}` : `未签发 · ${receipt.fresh ? "新生成" : "已复用"}`;
      mark.classList.add("rw-version-receipt");
    }
  } catch { /* Storage can be unavailable; successful generation must still open its report. */ }
}

/** The animation describes document assembly, not simulated test execution or API progress. */
export function startReportGeneration(root: HTMLElement, signal: AbortSignal, projectName: string) {
  const main = root.querySelector<HTMLElement>("main")!;
  const layout = main.querySelector<HTMLElement>(".rd-reading-layout")!;
  const wasInert = layout.inert;
  const started = performance.now();
  const timers = new Map<ReturnType<typeof setTimeout>, () => void>();
  let disposed = false;
  const overlay = document.createElement("div");
  overlay.className = "rw-generation";
  overlay.dataset.phase = "forming";
  overlay.innerHTML = `<div class="rw-generation-scene">
    <div class="rw-manuscript" aria-hidden="true">
      <div class="rw-manuscript-sheet">
        <div class="rw-manuscript-brand"><span class="rw-manuscript-logo"></span><span>测试报告</span></div>
        <div class="rw-manuscript-title"><i></i><i></i></div>
        <div class="rw-manuscript-section"><b>01</b><div><i></i><i></i><i></i></div></div>
        <div class="rw-manuscript-matrix"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="rw-manuscript-section rw-manuscript-last"><b>02</b><div><i></i><i></i></div></div>
        <span class="rw-manuscript-folio">${PLATFORM_BRAND.name} <b>01</b></span>
        <span class="rw-manuscript-scan"></span>
      </div>
    </div>
    <div class="rw-generation-copy">
      <span class="rw-generation-project"></span>
      <h2>报告正在成形</h2>
      <p role="status" aria-live="polite" aria-atomic="true"><span class="rw-generation-status">正在生成测试报告</span><span class="rw-generation-dots" aria-hidden="true"><i></i><i></i><i></i></span></p>
    </div>
  </div>`;
  overlay.querySelector(".rw-generation-project")!.textContent = projectName;
  const logo = root.querySelector<HTMLImageElement>(".rw-project-logo")?.cloneNode(true) as HTMLImageElement | undefined;
  if (logo) { logo.className = ""; logo.alt = ""; overlay.querySelector(".rw-manuscript-logo")!.append(logo); }
  const status = overlay.querySelector<HTMLElement>(".rw-generation-status")!;
  const later = (duration: number, done: () => void) => {
    const timer = setTimeout(() => { timers.delete(timer); if (!disposed) done(); }, duration);
    timers.set(timer, done);
  };
  const wait = (duration: number) => new Promise<void>(resolve => {
    if (disposed || duration <= 0) resolve();
    else later(duration, resolve);
  });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const [timer, resolve] of timers) { clearTimeout(timer); resolve(); }
    timers.clear();
    overlay.remove();
    layout.inert = wasInert;
    layout.removeAttribute("aria-busy");
    delete root.dataset.reportGenerating;
    signal.removeEventListener("abort", dispose);
  };
  root.dataset.reportGenerating = "true";
  layout.inert = true;
  layout.setAttribute("aria-busy", "true");
  main.append(overlay);
  signal.addEventListener("abort", dispose, { once: true });
  later(minimumDuration, () => { if (!disposed) { overlay.dataset.phase = "waiting"; status.textContent = "仍在生成，请稍候"; } });
  // On small screens the report starts below the fold. Bring the animation into view once.
  const scene = overlay.querySelector<HTMLElement>(".rw-generation-scene")!;
  if (scene.getBoundingClientRect().bottom > window.innerHeight - 24) {
    scene.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  return {
    dispose,
    async finish(report: { id: string; version?: number }, fresh: boolean): Promise<boolean> {
      await wait(minimumDuration - (performance.now() - started));
      if (disposed || signal.aborted) return false;
      overlay.dataset.phase = "ready";
      overlay.querySelector("h2")!.textContent = fresh ? "新报告已成稿" : "报告已就绪";
      status.textContent = fresh ? "新报告 · 待申请签发" : "内容未变 · 沿用当前报告";
      await wait(600);
      if (disposed || signal.aborted) return false;
      try { sessionStorage.setItem(receiptKey, JSON.stringify({ id: report.id, ...(typeof report.version === "number" ? { version: report.version } : {}), fresh, at: Date.now() })); } catch { /* Optional visual receipt. */ }
      return true;
    }
  };
}
