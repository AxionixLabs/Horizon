import type { WebTaskSyncConfig } from "../../src/task-sync/config.js";
import type { WebTask } from "../../src/task-sync/tasks.js";

export const syncConfig: WebTaskSyncConfig = { enabled: false, mcpUrl: "https://mcp-gw.dingtalk.com/server/test?key=private-key",
  baseId: "base", tableId: "table", intervalMs: 300_000 };
export const task = (id: string): WebTask => ({ id, name: `任务${id}`, details: "调整同步频率", system: "ERPQ7", status: "未开始" });
export const record = (id: string, name = `任务${id}`) => ({ recordId: id,
  cells: { HYG97Kg: name, cQMo3Bj: "调整同步频率", R89rQJI: { name: "ERPQ7" }, "8G5gJHa": { name: "未开始" } } });

export function mcpServer(page: (args: any) => unknown, options: { sse?: boolean; text?: boolean; session?: boolean } = {}) {
  const calls: Array<{ method: string; params: any }> = [];
  const request: typeof fetch = async (_input, init) => {
    if (init?.method === "DELETE") { calls.push({ method: "DELETE", params: {} }); return new Response(null, { status: 204 }); }
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    let result: unknown;
    if (body.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: {} } };
    else {
      if (body.params.name !== "query_records") throw new Error("Unexpected tool");
      const payload = { status: "success", data: page(body.params.arguments) };
      result = options.text ? { content: [{ type: "text", text: JSON.stringify(payload) }] } : { structuredContent: payload };
    }
    const message = { jsonrpc: "2.0", id: body.id, result };
    const headers = options.session ? { "Mcp-Session-Id": "test-session" } : undefined;
    return options.sse
      ? new Response(`: heartbeat\r\n\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress" })}\r\n\r\ndata: ${JSON.stringify(message)}\r\n\r\n`,
        { headers: { ...headers, "Content-Type": "text/event-stream" } })
      : Response.json(message, { headers });
  };
  return { request, calls };
}
