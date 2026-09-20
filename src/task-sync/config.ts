export interface WebTaskSyncConfig {
  enabled: boolean;
  mcpUrl: string;
  baseId: string;
  tableId: string;
  intervalMs: number;
}

export function loadWebTaskSyncConfig(): WebTaskSyncConfig | undefined {
  const flag = process.env.WEB_TASK_SYNC_ENABLED?.trim() || "false";
  if (flag !== "true" && flag !== "false") throw new Error("WEB_TASK_SYNC_ENABLED must be true or false");
  const mcpUrl = process.env.DINGTALK_AI_TABLE_MCP_URL?.trim();
  if (!mcpUrl) {
    if (flag === "true") throw new Error("DINGTALK_AI_TABLE_MCP_URL is required for Web task sync");
    return undefined;
  }
  let url: URL;
  try { url = new URL(mcpUrl); }
  catch { throw new Error("DINGTALK_AI_TABLE_MCP_URL must be a valid HTTPS URL"); }
  if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.username || url.password || url.hash
    || !url.searchParams.get("key")) {
    throw new Error("DINGTALK_AI_TABLE_MCP_URL must use the DingTalk HTTPS gateway with a key");
  }
  return {
    enabled: flag === "true", mcpUrl,
    baseId: "N7dx2rn0JbNbkLYOTy3Db94lJMGjLRb3", tableId: "fkaYk9N", intervalMs: 5 * 60 * 1000,
  };
}
