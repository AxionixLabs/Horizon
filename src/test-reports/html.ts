import { PROJECT_LOGO_CONFIG } from "../release-testing/project-logos.js";

export function reportProjectLogo(options: { projectLogoDataUrl?: string }): string {
  return options.projectLogoDataUrl && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(options.projectLogoDataUrl) ? options.projectLogoDataUrl : PROJECT_LOGO_CONFIG.generic;
}

export function reportHtml(value: unknown): string {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
