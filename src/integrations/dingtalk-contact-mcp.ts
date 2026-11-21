import { DingTalkMcp, McpQueryError, object } from "./dingtalk-table-mcp.js";

export function validateDingTalkContactMcpUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.port
      || url.username || url.password || url.hash || !url.searchParams.get("key")) throw new Error();
    return url.href;
  } catch { throw new Error("DINGTALK_CONTACT_MCP_URL must use the DingTalk HTTPS gateway with a key"); }
}

export interface DingTalkContactClient {
  initialize(): Promise<void>;
  searchUsersByName?(name: string): Promise<DingTalkContactCandidate[]>;
  searchUserIdsByName(name: string): Promise<string[]>;
  close(): Promise<void>;
}

export interface DingTalkContactCandidate {
  userId: string;
  name?: string;
  department?: string;
  position?: string;
  jobNumber?: string;
}

/** Read-only DingTalk directory MCP client; it never calls table tools. */
export class DingTalkContactMcp extends DingTalkMcp {
  async searchUsersByName(name: string): Promise<DingTalkContactCandidate[]> {
    const keyword = name.trim();
    if (!keyword || keyword.length > 100) throw new McpQueryError("Invalid DingTalk contact name");
    const result = await this.rpc("tools/call", { name: "search_user_by_key_word", arguments: { keyWord: keyword } });
    if (result.isError) throw new McpQueryError("DingTalk contact search failed");
    const content = Array.isArray(result.content) ? result.content.map(object).find(item => item.type === "text") : undefined;
    const data = object(result.structuredContent ?? JSON.parse(String(content?.text)));
    const clean = (value: unknown): string | undefined => {
      if (typeof value !== "string") return undefined;
      const normalized = value.trim();
      return normalized && normalized.length <= 160 && !/[\r\n\u0000]/.test(normalized) ? normalized : undefined;
    };
    const field = (value: Record<string, unknown>, keys: string[]): string | undefined => {
      for (const key of keys) {
        const candidate = clean(value[key]);
        if (candidate) return candidate;
      }
      return undefined;
    };
    const candidates: DingTalkContactCandidate[] = [];
    const add = (value: unknown): void => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const item = value as Record<string, unknown>;
      const userId = field(item, ["userId", "userid", "user_id", "id"]);
      if (!userId) return;
      const candidate: DingTalkContactCandidate = {
        userId,
        ...(field(item, ["name", "userName", "username", "realname", "displayName"]) ? { name: field(item, ["name", "userName", "username", "realname", "displayName"]) } : {}),
        ...(field(item, ["department", "departmentName", "deptName", "orgName"]) ? { department: field(item, ["department", "departmentName", "deptName", "orgName"]) } : {}),
        ...(field(item, ["position", "positionName", "title", "jobTitle"]) ? { position: field(item, ["position", "positionName", "title", "jobTitle"]) } : {}),
        ...(field(item, ["jobNumber", "jobNo", "employeeId", "employeeNo"]) ? { jobNumber: field(item, ["jobNumber", "jobNo", "employeeId", "employeeNo"]) } : {}),
      };
      if (!candidates.some(existing => existing.userId === candidate.userId)) candidates.push(candidate);
    };
    for (const key of ["candidates", "users", "contacts", "list"]) {
      const values = data[key];
      if (Array.isArray(values)) values.forEach(add);
    }
    const ids = data.userId;
    if (Array.isArray(ids)) ids.forEach(value => add({ userId: value }));
    if (!candidates.length) throw new McpQueryError("DingTalk contact search returned no user ID list");
    return candidates;
  }

  async searchUserIdsByName(name: string): Promise<string[]> {
    return (await this.searchUsersByName(name)).map(candidate => candidate.userId);
  }
}

export function createDingTalkContactResolver(url: string,
  createClient: (value: string, signal: AbortSignal) => DingTalkContactClient
    = (value, signal) => new DingTalkContactMcp(value, signal)): (name: string) => Promise<string[]> {
  const validatedUrl = validateDingTalkContactMcpUrl(url);
  return async name => {
    const client = createClient(validatedUrl, AbortSignal.timeout(30_000));
    try {
      await client.initialize();
      return await client.searchUserIdsByName(name);
    } finally {
      await client.close();
    }
  };
}

export function createDingTalkContactCandidateResolver(url: string,
  createClient: (value: string, signal: AbortSignal) => DingTalkContactClient
    = (value, signal) => new DingTalkContactMcp(value, signal)): (name: string) => Promise<DingTalkContactCandidate[]> {
  const validatedUrl = validateDingTalkContactMcpUrl(url);
  return async name => {
    const client = createClient(validatedUrl, AbortSignal.timeout(30_000));
    try {
      await client.initialize();
      if (client.searchUsersByName) return await client.searchUsersByName(name);
      return (await client.searchUserIdsByName(name)).map(userId => ({ userId }));
    } finally {
      await client.close();
    }
  };
}

export function contactLookupStatus(ids: string[]): "matched" | "not_found" | "ambiguous" {
  return ids.length === 1 ? "matched" : ids.length === 0 ? "not_found" : "ambiguous";
}
