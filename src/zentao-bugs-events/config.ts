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
  const key = env.ZENTAO_BUGS_SUBMISSION_KEY?.trim();
  if (key && (Buffer.from(key, "base64").length !== 32 || Buffer.from(key, "base64").toString("base64") !== key)) {
    throw new Error("ZENTAO_BUGS_SUBMISSION_KEY must be a 32-byte base64 key");
  }
  const duration = (name: string, fallback: number): number => {
    const value = env[name]?.trim();
    const parsed = value ? Number(value) : fallback;
    if (!Number.isSafeInteger(parsed) || parsed < 1_000 || parsed > 3_600_000) throw new Error(`${name} must be between 1000 and 3600000`);
    return parsed;
  };
  if (/[\r\n\u0000]/.test(directory)) throw new Error("ZENTAO_BUGS_SUBMISSION_DIR must be a valid path");
  const config = {
    url,
    ...(key ? { submissionKey: Buffer.from(key, "base64") } : {}),
    submissionQueueTimeoutMs: duration("ZENTAO_BUGS_QUEUE_TIMEOUT_MS", 180_000),
    submissionExecutionTimeoutMs: duration("ZENTAO_BUGS_EXECUTION_TIMEOUT_MS", 600_000),
    ...(notificationWebhookUrl ? { notificationWebhookUrl:
      validateDingTalkLogSubmissionConnectorUrl(notificationWebhookUrl) } : {}),
    ...(contactMcpUrl ? { contactMcpUrl: validateDingTalkLogSubmissionContactMcpUrl(contactMcpUrl) } : {}),
    submissionDirectory: resolve(directory),
  };
  validateZentaoBugsEventsConfig(config);
  return config;
}
