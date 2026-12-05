import { mountReportReading } from "./report-reading.js";
import { mountReportDefects } from "./report-defects.js";
import { platformStorageKey } from "../../../src/branding.js";

const themeKey = platformStorageKey("report.theme");
type Theme = "light" | "dark";

export function recommendedReportFormat(platform: string, userAgent: string, touchPoints: number): "docx" | "pages" {
  if (/Android|iPhone|iPad|iPod/i.test(userAgent) || (/Mac/i.test(platform) && touchPoints > 1)) return "docx";
  if (/Mac/i.test(platform)) return "pages";
  if (/Win/i.test(platform)) return "docx";
  return "docx";
}

function savedTheme(): Theme | undefined {
  try { const value = localStorage.getItem(themeKey); return value === "light" || value === "dark" ? value : undefined; }
  catch { return undefined; }
}

/** Toolbar controls survive body replacements; reader bindings follow the current body. */
export function mountReportInteractions(root: HTMLElement, signal: AbortSignal) {
  root.dataset.enhanced = "true";
  const media = matchMedia("(prefers-color-scheme: dark)");
  let choice = savedTheme();
  let messageTimer: ReturnType<typeof setTimeout> | undefined;
  const applyTheme = () => {
    const theme = choice ?? (media.matches ? "dark" : "light");
    root.dataset.theme = theme;
    root.querySelectorAll<HTMLButtonElement>("[data-report-theme]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.reportTheme === theme)));
  };
  applyTheme();
  media.addEventListener("change", applyTheme, { signal });
  const syncTheme = () => { choice = savedTheme(); applyTheme(); };
  window.addEventListener("storage", event => { if (event.key === themeKey) syncTheme(); }, { signal });
  window.addEventListener("report-theme-change", event => {
    const value = (event as CustomEvent<unknown>).detail;
    if (value === "light" || value === "dark") { choice = value; applyTheme(); }
  }, { signal });

  const live = root.querySelector<HTMLElement>(".rd-live");
  const announce = (message: string) => {
    if (!live || signal.aborted) return;
    clearTimeout(messageTimer);
    live.textContent = message;
    messageTimer = setTimeout(() => { live.textContent = ""; }, 4000);
  };
  const selectText = (node: HTMLElement) => {
    const range = document.createRange(); range.selectNodeContents(node);
    const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
  };
  const legacyCopy = (value: string) => {
    const input = document.createElement("textarea");
    input.value = value;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.append(input);
    input.focus(); input.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { copied = false; }
    input.remove();
    return copied;
  };
  const copyText = async (value: string, fallbackNode: HTMLElement) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch { /* Try the browser's legacy clipboard path below. */ }
    if (legacyCopy(value)) return true;
    if (!signal.aborted) selectText(fallbackNode);
    return false;
  };
  let sidebar: HTMLElement | null, menu: HTMLButtonElement | null;
  const download = root.querySelector<HTMLElement>(".rd-download");
  const downloadToggle = root.querySelector<HTMLButtonElement>("[data-report-download-toggle]");
  const downloadMenu = root.querySelector<HTMLElement>(".rd-download-menu");
  const downloadLinks = [...root.querySelectorAll<HTMLAnchorElement>("[data-report-download]")];
  // Raw report files are directly verifiable; the archive remains available for compliance retention.
  const recommendation = "docx";
  for (const link of downloadLinks) {
    const badge = link.querySelector<HTMLElement>("[data-report-recommended]");
    if (badge) badge.hidden = link.dataset.reportDownload !== recommendation;
  }
  const setDownloadMenu = (open: boolean) => {
    if (downloadMenu) downloadMenu.hidden = !open;
    downloadToggle?.setAttribute("aria-expanded", String(open));
  };
  let downloading = false;
  const downloads = new Map<string, ReturnType<typeof setTimeout>>();
  const startDownload = async (link: HTMLAnchorElement) => {
    if (downloading) return;
    downloading = true;
    setDownloadMenu(false);
    downloadToggle?.setAttribute("aria-busy", "true");
    announce(`正在准备 ${link.dataset.reportDownload === "bundle" ? "合规归档包" : link.dataset.reportExtension?.toUpperCase()} 下载…`);
    try {
      const response = await fetch(link.href, { signal });
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => undefined);
        const message = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "下载失败，请稍后重试";
        throw new Error(message);
      }
      const blob = await response.blob();
      if (signal.aborted) return;
      const disposition = response.headers.get("content-disposition") ?? "";
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
      const filename = encoded ? decodeURIComponent(encoded) : `test-report.${link.dataset.reportExtension === "bundle" ? "zip" : link.dataset.reportExtension}`;
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl; anchor.download = filename; anchor.hidden = true;
      document.body.append(anchor); anchor.click(); anchor.remove();
      downloads.set(objectUrl, setTimeout(() => { URL.revokeObjectURL(objectUrl); downloads.delete(objectUrl); }, 60_000));
      announce("报告文件已准备好，请查看浏览器下载列表");
    } catch (error) {
      if (!signal.aborted) announce(error instanceof Error ? error.message : "下载失败，请稍后重试");
    } finally {
      downloading = false;
      downloadToggle?.removeAttribute("aria-busy");
    }
  };
  const setMenu = (open: boolean) => {
    if (sidebar) sidebar.dataset.open = String(open);
    menu?.setAttribute("aria-expanded", String(open));
  };
  let contentController: AbortController;
  let reading: ReturnType<typeof mountReportReading>;
  const refreshDocument = () => {
    contentController?.abort();
    contentController = new AbortController();
    sidebar = root.querySelector<HTMLElement>(".rd-sidebar");
    menu = root.querySelector<HTMLButtonElement>("[data-report-menu]");
    reading = mountReportReading(root, contentController.signal, () => setMenu(false));
    mountReportDefects(root, contentController.signal, reading.navigate, reading.refresh);
  };
  refreshDocument();

  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-report-download-toggle]")) {
      const open = downloadToggle?.getAttribute("aria-expanded") !== "true";
      setDownloadMenu(open);
      if (open) downloadLinks.find(link => link.dataset.reportDownload === recommendation)?.focus();
      return;
    }
    const downloadLink = event.target.closest<HTMLAnchorElement>("[data-report-download]");
    if (downloadLink) {
      if (/^https?:$/.test(location.protocol)) { event.preventDefault(); void startDownload(downloadLink); }
      else setDownloadMenu(false);
      return;
    }
    if (event.target.closest("[data-report-menu]")) {
      setMenu(menu?.getAttribute("aria-expanded") !== "true");
      return;
    }
    const themeButton = event.target.closest<HTMLElement>("[data-report-theme]");
    if (themeButton) {
      choice = themeButton.dataset.reportTheme === "dark" ? "dark" : "light";
      try { localStorage.setItem(themeKey, choice); } catch { /* Theme still works when storage is disabled. */ }
      applyTheme();
      window.dispatchEvent(new CustomEvent("report-theme-change", { detail: choice }));
      return;
    }
    const nav = event.target.closest<HTMLElement>("[data-report-nav]");
    if (nav) {
      event.preventDefault();
      reading.navigate(nav.dataset.reportNav!);
      return;
    }
    const actionTarget = event.target.closest<HTMLElement>("[data-report-action]");
    const action = actionTarget?.dataset.reportAction;
    if (action === "print") window.print();
    if (action === "top") { event.preventDefault(); reading.top(); root.querySelector<HTMLButtonElement>("[data-report-theme]")?.focus({ preventScroll: true }); }
    if (action === "copy") {
      const code = root.querySelector<HTMLElement>("[data-report-fingerprint]");
      if (!code) return;
      void copyText(code.textContent ?? "", code).then(copied => announce(copied ? "内容指纹已复制" : "复制失败，请按 Ctrl+C 完成复制"));
    }
    if (action === "copy-verification-url") {
      const value = actionTarget?.dataset.verificationUrl ?? "";
      if (!value) return;
      const node = root.querySelector<HTMLElement>("[data-report-verification-url]");
      if (!node) return;
      void copyText(value, node).then(copied => announce(copied ? "验真地址已复制" : "复制失败，请按 Ctrl+C 完成复制"));
    }
  }, { signal });
  document.addEventListener("click", event => {
    if (event.target instanceof Node && !sidebar?.contains(event.target)) setMenu(false);
    if (event.target instanceof Node && !download?.contains(event.target)) setDownloadMenu(false);
  }, { signal });
  root.addEventListener("keydown", event => {
    if (downloadToggle?.getAttribute("aria-expanded") === "true") {
      if (event.key === "Escape") { event.preventDefault(); setDownloadMenu(false); downloadToggle.focus(); return; }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const current = downloadLinks.indexOf(document.activeElement as HTMLAnchorElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? downloadLinks.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + downloadLinks.length) % downloadLinks.length;
        downloadLinks[next]?.focus();
      }
    }
    if (event.key === "Escape" && menu?.getAttribute("aria-expanded") === "true") {
      event.preventDefault(); setMenu(false); menu.focus();
    }
  }, { signal });
  download?.addEventListener("focusout", event => {
    if (event.relatedTarget instanceof Node && !download.contains(event.relatedTarget)) setDownloadMenu(false);
  }, { signal });

  let closedDetails: HTMLDetailsElement[] = [];
  window.addEventListener("beforeprint", () => { closedDetails = [...root.querySelectorAll<HTMLDetailsElement>("details:not([open])")]; closedDetails.forEach(details => { details.open = true; }); }, { signal });
  window.addEventListener("afterprint", () => { closedDetails.forEach(details => { details.open = false; }); closedDetails = []; }, { signal });
  signal.addEventListener("abort", () => {
    contentController.abort(); clearTimeout(messageTimer); delete root.dataset.enhanced;
    for (const [url, timer] of downloads) { clearTimeout(timer); URL.revokeObjectURL(url); }
    downloads.clear();
  }, { once: true });
  return { refreshDocument };
}
