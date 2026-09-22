import { isIP } from "node:net";

export interface AccessConfig {
  adminToken?: string;
  gitlabToken?: string;
  githubSecret?: string;
  releaseToken?: string;
  trustedWebhookIps: string[];
}

export function loadAccessConfig(env: NodeJS.ProcessEnv = process.env): AccessConfig {
  const token = (key: string) => {
    const value = env[key]?.trim();
    if (value && (value.length < 32 || /[\r\n]/.test(value))) throw new Error(`${key} must contain at least 32 characters without line breaks`);
    return value || undefined;
  };
  const trustedWebhookIps = (env.WEBHOOK_TRUSTED_IPS ?? "127.0.0.1,::1").split(",").map(value => value.trim()).filter(Boolean);
  if (trustedWebhookIps.some(value => !isIP(value))) throw new Error("WEBHOOK_TRUSTED_IPS must contain exact IPv4 or IPv6 addresses");
  return { adminToken: token("ADMIN_API_TOKEN"), gitlabToken: token("WEBHOOK_GITLAB_TOKEN"),
    githubSecret: token("WEBHOOK_GITHUB_SECRET"), releaseToken: token("WEBHOOK_RELEASE_TOKEN"), trustedWebhookIps };
}
