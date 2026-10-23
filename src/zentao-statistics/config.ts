import type { QaReportConfig } from "../reporting/config.js";

export interface ZentaoStatisticsConfig {
  enabled: boolean;
  webhookUrl?: string;
  connection: Pick<QaReportConfig, "baseUrl" | "token" | "account" | "password">;
  groups: Array<{ name: string; products: string[] }>;
}

export function loadZentaoStatisticsConfig(app?: QaReportConfig, web?: QaReportConfig): ZentaoStatisticsConfig | undefined {
  const flag = process.env.ZENTAO_STATS_ENABLED?.trim() || "false";
  if (!["true", "false"].includes(flag)) throw new Error("ZENTAO_STATS_ENABLED must be true or false");
  const enabled = flag === "true";
  const raw = process.env.ZENTAO_STATS_WEBHOOK_URL?.trim();
  let webhookUrl: string | undefined;
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" || url.hostname !== "connector.dingtalk.com" || url.port
        || url.username || url.password || url.search || url.hash
        || !/^\/webhook\/flow\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) throw new Error();
      webhookUrl = url.href;
    } catch { throw new Error("ZENTAO_STATS_WEBHOOK_URL must be a DingTalk connector HTTPS flow URL"); }
  }
  if (enabled && (!app || !web || !webhookUrl)) {
    throw new Error("Enabled ZenTao statistics require ZenTao credentials, App/Web products and ZENTAO_STATS_WEBHOOK_URL");
  }
  if (!app || !web) return undefined;
  return { enabled, webhookUrl,
    connection: { baseUrl: app.baseUrl, token: app.token, account: app.account, password: app.password },
    groups: [{ name: "App", products: app.products }, { name: "Web", products: web.products }] };
}
