import { resolve } from "node:path";

export interface DingTalkMcpSessionConfig {
  instanceId: string;
  directory: string;
  encryptionKey: Buffer;
  oauthClientId: string;
  browserPath?: string;
}

export function loadDingTalkMcpSessionConfig(env: NodeJS.ProcessEnv = process.env): DingTalkMcpSessionConfig | undefined {
  const flag = env.DINGTALK_MCP_SESSION_ENABLED?.trim() || "false";
  if (flag !== "true" && flag !== "false") throw new Error("DINGTALK_MCP_SESSION_ENABLED must be true or false");
  if (flag === "false") return undefined;
  const rawKey = env.DINGTALK_MCP_SESSION_KEY?.trim() || "";
  const encryptionKey = Buffer.from(rawKey, "base64");
  if (!/^[A-Za-z0-9+/]{43}=$/.test(rawKey) || encryptionKey.length !== 32) {
    throw new Error("DINGTALK_MCP_SESSION_KEY must be a base64 encoded 32-byte key");
  }
  const instanceId = env.DINGTALK_MCP_INSTANCE_ID?.trim() || "5217696";
  if (!/^[1-9]\d{0,15}$/.test(instanceId)) throw new Error("DINGTALK_MCP_INSTANCE_ID must be a positive instance ID");
  const oauthClientId = env.DINGTALK_MCP_OAUTH_CLIENT_ID?.trim() || "dingbakuoyxavyp5ruxw";
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(oauthClientId)) throw new Error("DINGTALK_MCP_OAUTH_CLIENT_ID must be a valid client ID");
  return { instanceId, encryptionKey,
    oauthClientId,
    directory: resolve(env.DINGTALK_MCP_SESSION_DIR?.trim() || ".artifacts/dingtalk-mcp"),
    browserPath: env.DINGTALK_MCP_BROWSER_PATH?.trim() || undefined };
}

export function detailUrl(instanceId: string): string {
  return `https://aihub.dingtalk.com/mcp/used/detail?instanceId=${instanceId}`;
}

export function loadDingTalkMcpStandaloneConfig(env: NodeJS.ProcessEnv = process.env) {
  const session = loadDingTalkMcpSessionConfig(env);
  if (!session) throw new Error("DINGTALK_MCP_SESSION_ENABLED must be true");
  const adminToken = env.ADMIN_API_TOKEN?.trim();
  if (!adminToken || adminToken.length < 32 || /[\r\n]/.test(adminToken)) throw new Error("ADMIN_API_TOKEN must contain at least 32 characters without line breaks");
  const port = env.DINGTALK_MCP_PORT?.trim() || "8001";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error("DINGTALK_MCP_PORT must be a valid port");
  return { session, adminToken, host: env.DINGTALK_MCP_HOST?.trim() || "127.0.0.1", port: Number(port) };
}
