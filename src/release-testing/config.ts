import { validateDingTalkContactMcpUrl } from "../integrations/dingtalk-contact-mcp.js";

export interface ReleaseTestingConfig {
  contactMcpUrl?: string;
  notifications?: { enabled: boolean; publicUrl?: string };
}

export function loadReleaseTestingConfig(env: NodeJS.ProcessEnv = process.env): ReleaseTestingConfig {
  const raw = env.DINGTALK_CONTACT_MCP_URL?.trim();
  const enabled = env.TASK_NOTIFICATION_ENABLED === "true";
  if (env.TASK_NOTIFICATION_ENABLED && !["true", "false"].includes(env.TASK_NOTIFICATION_ENABLED)) throw new Error("TASK_NOTIFICATION_ENABLED must be true or false");
  const publicUrl = env.TASK_NOTIFICATION_PUBLIC_URL?.trim();
  if (publicUrl) {
    const url = new URL(publicUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("TASK_NOTIFICATION_PUBLIC_URL must be an HTTP(S) page URL without credentials, query or fragment");
  }
  if (enabled && (!publicUrl || !env.ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN || !env.ZENTAO_WEBHOOK_TEST_SECRET)) throw new Error("Task notifications require a public page URL and the test robot credential pair");
  return { ...(raw ? { contactMcpUrl: validateDingTalkContactMcpUrl(raw) } : {}),
    ...(env.TASK_NOTIFICATION_ENABLED || publicUrl ? { notifications: { enabled, publicUrl } } : {}) };
}
