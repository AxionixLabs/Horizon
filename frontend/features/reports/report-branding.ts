import { compatibilityVersionIconUrl } from "../../shared/compatibility-assets.js";
import { platformIconUrl } from "../../shared/platform-assets.js";

export function mountReportBranding(root: HTMLElement, signal: AbortSignal): void {
  const load = (img: HTMLImageElement, src: string) => {
    const fallback = img.parentElement?.querySelector("svg");
    if (img.getAttribute("src") === src) return;
    img.addEventListener("load", () => { img.hidden = false; fallback?.setAttribute("hidden", ""); }, { once: true, signal });
    img.src = src;
  };
  root.querySelectorAll<HTMLImageElement>("[data-report-platform-logo]:not([data-report-system-logo])").forEach(img => {
    load(img, platformIconUrl(img.dataset.reportPlatformLogo!));
  });
  root.querySelectorAll<HTMLImageElement>("[data-report-system-logo]").forEach(img => {
    const source = compatibilityVersionIconUrl(img.dataset.reportSystemLogo!, img.dataset.reportSystemVersion!);
    if (!source) img.dataset.reportPlatformLogo = img.dataset.reportSystemPlatform!;
    load(img, source ?? platformIconUrl(img.dataset.reportSystemPlatform!));
  });
}
