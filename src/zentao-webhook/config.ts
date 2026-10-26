import { isIP } from "node:net";
import type { QaReportConfig } from "../reporting/config.js";

export interface ZentaoWebhookConfig {
  connection: Pick<QaReportConfig, "baseUrl" | "token" | "account" | "password">;
  groups: Array<{ name: "app" | "web"; products: string[] }>;
  token?: string;
  trustedIps: string[];
  connectorUrl?: string;
  contactMcpUrl?: string;
  tasks?: { projects: number[]; ocr: boolean };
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
  let connectorUrl: string | undefined;
  const rawConnector = process.env.ZENTAO_WEBHOOK_CONNECTOR_URL?.trim();
  if (rawConnector) {
    try {
      const url = new URL(rawConnector);
      if (url.protocol !== "https:" || url.hostname !== "connector.dingtalk.com" || url.port
        || url.username || url.password || url.search || url.hash
        || !/^\/webhook\/flow\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) throw new Error();
      connectorUrl = url.href;
    } catch { throw new Error("ZENTAO_WEBHOOK_CONNECTOR_URL must be a DingTalk connector HTTPS flow URL"); }
  }
  let contactMcpUrl: string | undefined;
  const rawContactMcp = process.env.DINGTALK_CONTACT_MCP_URL?.trim();
  if (rawContactMcp) {
    try {
      const url = new URL(rawContactMcp);
      if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.username || url.password || url.hash || !url.searchParams.get("key")) throw new Error();
      contactMcpUrl = url.href;
    } catch { throw new Error("DINGTALK_CONTACT_MCP_URL must use the DingTalk HTTPS gateway with a key"); }
  }
  const taskFlag = process.env.ZENTAO_TASK_WEBHOOK_ENABLED?.trim() || "false";
  const ocrFlag = process.env.ZENTAO_TASK_OCR_ENABLED?.trim() || "false";
  if (!["true", "false"].includes(taskFlag) || !["true", "false"].includes(ocrFlag)) throw new Error("ZENTAO_TASK flags must be true or false");
  const projects = [...new Set((process.env.ZENTAO_TASK_PROJECTS ?? "").split(",").map(s => s.trim()).filter(Boolean))];
  if (taskFlag === "true" && (!projects.length || projects.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1))) {
    throw new Error("ZENTAO_TASK_PROJECTS must contain explicit project IDs when task notifications are enabled");
  }
  return { connection, token, trustedIps, connectorUrl, contactMcpUrl,
    ...(taskFlag === "true" ? { tasks: { projects: projects.map(Number), ocr: ocrFlag === "true" } } : {}), groups: [
    ...(app ? [{ name: "app" as const, products: app.products }] : []),
    ...(web ? [{ name: "web" as const, products: web.products }] : []),
  ] };
}
