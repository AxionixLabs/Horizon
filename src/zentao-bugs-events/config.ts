import { resolve } from "node:path";
import { validateZentaoBugsEventsConfig } from "./client.js";
import { validateDingTalkLogSubmissionConnectorUrl,
  validateDingTalkLogSubmissionContactMcpUrl } from "./dingtalk-webhook.js";
import type { ZentaoBugsEventsConfig } from "./types.js";

export interface ZentaoBugsEventsRuntimeConfig extends ZentaoBugsEventsConfig {
  submissionDirectory: string;
}

export function loadZentaoBugsEventsConfig(
  env: NodeJS.ProcessEnv = process.env,
): ZentaoBugsEventsRuntimeConfig | undefined {
  const url = env.ZENTAO_BUGS_URL?.trim();
  if (!url) return undefined;
  const notificationWebhookUrl = env.ZENTAO_BUGS_NOTIFY_WEBHOOK_URL?.trim();
  const contactMcpUrl = env.DINGTALK_CONTACT_MCP_URL?.trim();
  if (notificationWebhookUrl && !contactMcpUrl) {
    throw new Error("ZENTAO_BUGS_NOTIFY_WEBHOOK_URL requires DINGTALK_CONTACT_MCP_URL");
  }
  const directory = env.ZENTAO_BUGS_SUBMISSION_DIR?.trim() || ".artifacts/zentao-bugs-events";
  if (/[\r\n\u0000]/.test(directory)) throw new Error("ZENTAO_BUGS_SUBMISSION_DIR must be a valid path");
  const config = {
    url,
    ...(notificationWebhookUrl ? { notificationWebhookUrl:
      validateDingTalkLogSubmissionConnectorUrl(notificationWebhookUrl) } : {}),
    ...(contactMcpUrl ? { contactMcpUrl: validateDingTalkLogSubmissionContactMcpUrl(contactMcpUrl) } : {}),
    submissionDirectory: resolve(directory),
  };
  validateZentaoBugsEventsConfig(config);
  return config;
}
