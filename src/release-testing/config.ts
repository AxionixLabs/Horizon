import { validateDingTalkContactMcpUrl } from "../integrations/dingtalk-contact-mcp.js";

export interface ReleaseTestingConfig {
  contactMcpUrl?: string;
}

export function loadReleaseTestingConfig(env: NodeJS.ProcessEnv = process.env): ReleaseTestingConfig {
  const raw = env.DINGTALK_CONTACT_MCP_URL?.trim();
  return raw ? { contactMcpUrl: validateDingTalkContactMcpUrl(raw) } : {};
}
