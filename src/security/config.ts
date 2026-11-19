import { isIP } from "node:net";

export interface AccessConfig {
  adminToken?: string;
  gitlabToken?: string;
  githubSecret?: string;
  releaseToken?: string;
  releaseUploadToken?: string;
  releaseReadToken?: string;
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
  const releaseToken = token("WEBHOOK_RELEASE_TOKEN");
  // Release artifact access is deliberately scoped. The webhook token is only
  // for inbound release notifications and must never grant upload/read access;
  // the admin token must not become an implicit artifact credential either.
  const releaseUploadToken = token("RELEASE_UPLOAD_TOKEN");
  const releaseReadToken = token("RELEASE_READ_TOKEN");
  return { adminToken: token("ADMIN_API_TOKEN"), gitlabToken: token("WEBHOOK_GITLAB_TOKEN"),
    githubSecret: token("WEBHOOK_GITHUB_SECRET"), releaseToken,
    ...(releaseUploadToken ? { releaseUploadToken } : {}),
    ...(releaseReadToken ? { releaseReadToken } : {}), trustedWebhookIps };
}
