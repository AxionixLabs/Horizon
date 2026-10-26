import { DingTalkMcp, McpQueryError, object } from "./dingtalk-table-mcp.js";

/** Read-only DingTalk directory MCP client; it never calls table tools. */
export class DingTalkContactMcp extends DingTalkMcp {
  async searchUserIdsByName(name: string): Promise<string[]> {
    const keyword = name.trim();
    if (!keyword || keyword.length > 100) throw new McpQueryError("Invalid DingTalk contact name");
    const result = await this.rpc("tools/call", { name: "search_user_by_key_word", arguments: { keyWord: keyword } });
    if (result.isError) throw new McpQueryError("DingTalk contact search failed");
    const content = Array.isArray(result.content) ? result.content.map(object).find(item => item.type === "text") : undefined;
    const data = object(result.structuredContent ?? JSON.parse(String(content?.text)));
    if (!("userId" in data) || !Array.isArray(data.userId)) throw new McpQueryError("DingTalk contact search returned no user ID list");
    return [...new Set(data.userId.filter(value => typeof value === "string" && value.trim()).map(value => (value as string).trim()))];
  }
}

export function contactLookupStatus(ids: string[]): "matched" | "not_found" | "ambiguous" {
  return ids.length === 1 ? "matched" : ids.length === 0 ? "not_found" : "ambiguous";
}
