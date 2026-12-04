import type { TestReport } from "../types.js";
import { platformLabel } from "../../release-testing/catalog.js";
import { reportHtml } from "../html.js";

export function reportDate(value: string): string {
  return Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value)) : "时间未提供";
}

export function externalLink(value: string): string | undefined {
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
export const icon = (name: keyof typeof iconPaths) => `<svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`;

export function reportPlatformVersions(report: TestReport) {
  const platformIds = [...new Set(report.model.platformResults.map(target => target.platform))];
  const labels = platformIds.map(platformLabel).sort((a, b) => b.length - a.length);
  return platformIds.map(platform => {
    const label = platformLabel(platform);
    // Match the longest label so Android Tablet versions cannot be assigned to Android.
    const versions = report.model.document.clientVersions.filter(value => labels.find(item => value.startsWith(`${item} `)) === label)
      .map(value => value.slice(label.length + 1).trim()).filter(Boolean);
    return { platform, label, version: [...new Set(versions)].join(" / ") };
  });
}

export interface ReportRequirementVersionGroup {
  candidateId?: string;
  title: string;
  platforms: Array<{ platform: string; label: string; version?: string }>;
}

/** Keep each actual build attached to the requirement that supplied it. */
export function reportRequirementVersionGroups(report: TestReport): ReportRequirementVersionGroup[] {
  const requirements = report.model.requirements ?? [];
  if (requirements.length) return requirements.map(task => ({
    candidateId: task.candidateId,
    title: task.title,
    platforms: task.platforms.map(item => ({ platform: item.platform, label: platformLabel(item.platform), version: item.version?.trim() || undefined })),
  })).filter(group => group.platforms.length);
  return [{ title: "", platforms: reportPlatformVersions(report).map(item => ({ ...item, version: item.version || undefined })) }]
    .filter(group => group.platforms.length);
}

export function reportRequirementVersionText(report: TestReport): string {
  return reportRequirementVersionGroups(report).flatMap(group => group.platforms.map(item =>
    `${group.title ? `${group.title} · ` : ""}${item.label} ${item.version || "未提供版本"}`)).join("\n") || "未提供";
}
