import { isIP } from "node:net";
import type { QaReportConfig } from "../reporting/config.js";

export interface ZentaoWebhookConfig {
  connection: Pick<QaReportConfig, "baseUrl" | "token" | "account" | "password">;
  groups: Array<{ name: "app" | "web"; products: string[] }>;
  token?: string;
  trustedIps: string[];
}

export function loadZentaoWebhookConfig(app?: QaReportConfig, web?: QaReportConfig): ZentaoWebhookConfig | undefined {
  const enabled = process.env.ZENTAO_WEBHOOK_ENABLED?.trim() || "false";
  if (!["true", "false"].includes(enabled)) throw new Error("ZENTAO_WEBHOOK_ENABLED must be true or false");
  if (enabled === "false") return undefined;
  const connection = app ?? web;
  if (!connection) throw new Error("ZenTao webhook requires ZenTao credentials and product scope");
  const token = process.env.ZENTAO_WEBHOOK_TOKEN?.trim() || undefined;
  if (token && (token.length < 32 || /[\r\n]/.test(token))) throw new Error("ZENTAO_WEBHOOK_TOKEN must contain at least 32 characters without newlines");
  const trustedIps = [...new Set((process.env.ZENTAO_WEBHOOK_TRUSTED_IPS ?? "").split(",").map(s => s.trim()).filter(Boolean))];
  if (trustedIps.some(ip => !isIP(ip))) throw new Error("ZENTAO_WEBHOOK_TRUSTED_IPS must contain exact IP addresses");
  if (!token && !trustedIps.length) throw new Error("ZenTao webhook requires a source token or explicit trusted socket IPs");
  return { connection, token, trustedIps, groups: [
    ...(app ? [{ name: "app" as const, products: app.products }] : []),
    ...(web ? [{ name: "web" as const, products: web.products }] : []),
  ] };
}
