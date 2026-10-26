// Minimal read-only Streamable HTTP client: no model or model SDK is involved.
// All errors exposed to callers are controlled messages, never upstream bodies or URLs.
export class McpQueryError extends Error {}

export type JsonObject = Record<string, unknown>;
export function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new McpQueryError("Invalid MCP response object");
  return value as JsonObject;
}

function responseFor(value: unknown, id: number): JsonObject | undefined {
  return (Array.isArray(value) ? value : [value]).map(object)
    .find(item => item.jsonrpc === "2.0" && item.id === id);
}

async function readResponse(response: Response, id: number): Promise<JsonObject> {
  if (response.headers.get("content-type")?.includes("application/json")) {
    const reply = responseFor(await response.json(), id);
    if (!reply) throw new McpQueryError("MCP response ID mismatch");
    return reply;
  }
  if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
    throw new McpQueryError("Unsupported MCP response format");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw new McpQueryError("MCP stream ended before its response");
      buffer += decoder.decode(chunk.value, { stream: true });
      if (buffer.length > 4_000_000) throw new McpQueryError("MCP response exceeds size limit");
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, separator.index);
        buffer = buffer.slice(separator.index + separator[0].length);
        const data = event.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue;
        const reply = responseFor(JSON.parse(data), id);
        if (reply) return reply;
      }
    }
  } finally { await reader.cancel().catch(() => undefined); }
}

export class DingTalkMcp {
  private sessionId?: string;
  private protocolVersion = "2025-03-26";
  private sequence = 0;

  constructor(private readonly url: string, private readonly signal: AbortSignal,
    private readonly request: typeof fetch = fetch) {}

  protected async rpc(method: string, params: JsonObject, notification = false): Promise<JsonObject> {
    try {
      const id = notification ? undefined : ++this.sequence;
      const response = await this.request(this.url, {
        method: "POST", redirect: "error", signal: AbortSignal.any([this.signal, AbortSignal.timeout(30_000)]),
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
          ...(this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}),
          ...(method !== "initialize" ? { "MCP-Protocol-Version": this.protocolVersion } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }),
      });
      if (!response.ok) { await response.body?.cancel(); throw new McpQueryError(`DingTalk MCP HTTP ${response.status}`); }
      if (notification) { await response.body?.cancel(); return {}; }
      if (method === "initialize") this.sessionId = response.headers.get("Mcp-Session-Id") || undefined;
      const reply = await readResponse(response, id!);
      if (reply.error) throw new McpQueryError("DingTalk MCP JSON-RPC request failed");
      return object(reply.result);
    } catch (error) {
      if (error instanceof McpQueryError) throw error;
      throw new McpQueryError("DingTalk MCP request failed or timed out");
    }
  }

  async initialize(): Promise<void> {
    const result = await this.rpc("initialize", { protocolVersion: this.protocolVersion, capabilities: {},
      clientInfo: { name: "relayhub-dingtalk-mcp", version: "1.0.0" } });
    if (typeof result.protocolVersion !== "string" || !["2025-03-26", "2025-06-18", "2025-11-25"].includes(result.protocolVersion)) {
      throw new McpQueryError("Unsupported MCP protocol version");
    }
    this.protocolVersion = result.protocolVersion;
    await this.rpc("notifications/initialized", {}, true);
  }

  async queryRecords(args: JsonObject): Promise<JsonObject> {
    return this.readTool("query_records", args);
  }

  async listBases(args: JsonObject = {}): Promise<JsonObject> {
    return this.readTool("list_bases", args);
  }

  async searchBases(query: string, cursor?: string): Promise<JsonObject> {
    if (!query.trim() || query.trim().length > 200) throw new McpQueryError("Invalid DingTalk base search");
    return this.readTool("search_bases", { query: query.trim(), ...(cursor ? { cursor } : {}) });
  }

  async getBase(baseId: string): Promise<JsonObject> {
    if (!baseId.trim() || baseId.length > 200) throw new McpQueryError("Invalid DingTalk base ID");
    return this.readTool("get_base", { baseId });
  }

  async getTables(baseId: string, tableIds?: string[]): Promise<JsonObject> {
    if (!baseId.trim() || baseId.length > 200 || (tableIds && (tableIds.length > 10 || tableIds.some(id => !id.trim())))) {
      throw new McpQueryError("Invalid DingTalk table lookup");
    }
    return this.readTool("get_tables", { baseId, ...(tableIds?.length ? { tableIds } : {}) });
  }

  async searchEntities(entityType: string, keyword: string, limit = 50): Promise<JsonObject> {
    if (!/^[A-Z_]+$/.test(entityType) || !keyword.trim() || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new McpQueryError("Invalid DingTalk entity search");
    }
    return this.readTool("search_entities", { entityType, keyword: keyword.trim(), limit });
  }

  /** Write operations are restricted to the weekly report allowlist by its caller. */
  async writeRecords(tool: "create_records" | "create_sub_records" | "update_records" | "get_record_write_result", args: JsonObject): Promise<JsonObject> {
    return this.callTool(tool, args);
  }

  async searchPeople(userId: string, cursor?: string): Promise<JsonObject> {
    return this.readTool("search_entities", { entityType: "PERSON", keyword: userId, limit: 50, ...(cursor ? { cursor } : {}) });
  }

  private async readTool(name: "query_records" | "search_entities" | "list_bases" | "search_bases" | "get_base" | "get_tables", args: JsonObject): Promise<JsonObject> {
    return this.callTool(name, args);
  }

  protected async callTool(name: string, args: JsonObject): Promise<JsonObject> {
    const result = await this.rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new McpQueryError(`DingTalk MCP ${name} failed`);
    try {
      const content = Array.isArray(result.content) ? result.content.map(object).find(item => item.type === "text") : undefined;
      const payload = object(result.structuredContent ?? JSON.parse(String(content?.text)));
      if (payload.status !== "success") throw new McpQueryError("DingTalk table query did not succeed; pagination discarded");
      return object(payload.data);
    } catch (error) {
      if (error instanceof McpQueryError) throw error;
      throw new McpQueryError("Invalid DingTalk table query response");
    }
  }

  async close(): Promise<void> {
    if (!this.sessionId) return;
    try {
      const response = await this.request(this.url, { method: "DELETE", redirect: "error",
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(3_000)]),
        headers: { "Mcp-Session-Id": this.sessionId, "MCP-Protocol-Version": this.protocolVersion } });
      await response.body?.cancel();
    } catch { /* Session cleanup is best effort, including servers that reject DELETE. */ }
  }
}

export class DingTalkTableMcp extends DingTalkMcp {}
