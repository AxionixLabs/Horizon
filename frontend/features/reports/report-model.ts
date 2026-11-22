export function reportParams(hash: string): URLSearchParams { return new URLSearchParams(hash.split("?")[1] ?? ""); }
export function safeReportLink(value: string): string | undefined {
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
export function reportTime(value: string | number): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hour12: false }).format(date) : "时间未提供";
}
export const reportIdPattern = /^[A-Za-z0-9_-]{8,128}$/;
export function parseReportId(value: string): string | undefined {
  const text = value.trim();
  if (reportIdPattern.test(text)) return text;
  try {
    const url = new URL(text, location.origin);
    if (url.origin !== location.origin) return undefined;
    const id = /^\/api\/v1\/test-reports\/([A-Za-z0-9_-]{8,128})(?:\/page)?$/.exec(url.pathname)?.[1]
      ?? (url.pathname === "/management" && url.hash.startsWith("#reports?") ? reportParams(url.hash).get("id") : undefined);
    return id && reportIdPattern.test(id) ? id : undefined;
  } catch { return undefined; }
}
