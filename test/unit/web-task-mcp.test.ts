import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DingTalkTableMcp, McpQueryError } from "../../src/task-sync/mcp.js";
import { DingTalkWebTaskSource } from "../../src/task-sync/tasks.js";
import { mcpServer, record, syncConfig } from "../helpers/web-task-fixture.js";

const signal = () => new AbortController().signal;
describe("DingTalk MCP read-only collection", () => {
  for (const sse of [false, true]) it(`negotiates a session and reads every page (${sse ? "SSE" : "JSON"})`, async () => {
    const server = mcpServer(args => args.cursor ? { records: [record("b"), record("blank", "")] }
      : { records: [record("a")], nextCursor: "page2" }, { sse, text: sse, session: true });
    const request: typeof fetch = async (input, init) => {
      assert.equal(input, syncConfig.mcpUrl);
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init?.headers);
      if (server.calls.length) assert.equal(headers.get("Mcp-Session-Id"), "test-session");
      if (init?.method === "POST") assert.match(headers.get("accept")!, /application\/json, text\/event-stream/);
      return server.request(input, init);
    };
    const tasks = await new DingTalkWebTaskSource(syncConfig, request).collect(signal());
    assert.deepEqual(tasks.map(task => task.id), ["a", "b"]);
    assert.equal(tasks[0]?.system, "ERPQ7");
    assert.deepEqual(server.calls[0]?.params.capabilities, {});
    assert.deepEqual(server.calls.map(call => call.method), ["initialize", "notifications/initialized", "tools/call", "tools/call", "DELETE"]);
    assert.equal(server.calls[2]?.params.arguments.limit, 100);
  });

  it("discards partial scans on bad cursors, duplicates, malformed records and query errors", async () => {
    const failures = [
      { records: [record("b")], nextCursor: "page2" },
      { records: [record("b")], nextCursor: "error-v1:QUERY_RECORDS_ERROR" },
      { records: [record("a")] },
      { records: [{ recordId: "", cells: {} }] },
      { records: [{ recordId: "b", cells: { HYG97Kg: { text: "unknown format" } } }] },
      { records: null }, { records: [], nextCursor: 42 },
    ];
    for (const failure of failures) {
      const server = mcpServer(args => args.cursor ? failure : { records: [record("a")], nextCursor: "page2" });
      await assert.rejects(new DingTalkWebTaskSource(syncConfig, server.request).collect(signal()), McpQueryError);
      assert.equal(server.calls.filter(call => call.method === "tools/call").length, 2);
    }
  });

  it("handles empty cells without inventing task contents", async () => {
    const server = mcpServer(() => ({ records: [{ recordId: "a", cells: { HYG97Kg: "任务" } }, { recordId: "b", cells: {} }] }));
    assert.deepEqual(await new DingTalkWebTaskSource(syncConfig, server.request).collect(signal()),
      [{ id: "a", name: "任务", details: "", status: "", system: "", requesters: [], products: [], developers: [] }]);
  });

  it("does not expose credentials, bodies or raw network errors", async () => {
    for (const request of [
      async () => new Response("private-key", { status: 401 }),
      async () => { throw new Error(syncConfig.mcpUrl); },
      async () => new Response("private-key", { headers: { "Content-Type": "application/json" } }),
      async () => Response.json({ jsonrpc: "2.0", id: 999, result: {} }),
      async () => Response.json({ jsonrpc: "2.0", id: 1, error: { message: "private-key" } }),
      async () => new Response("", { headers: { "Content-Type": "text/plain" } }),
      async () => new Response("event: end\n\n", { headers: { "Content-Type": "text/event-stream" } }),
      async () => Response.json({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "unknown" } }),
      async () => Response.json({ jsonrpc: "2.0", id: 1, result: null }),
    ]) {
      await assert.rejects(new DingTalkWebTaskSource(syncConfig, request).collect(signal()), error => {
        assert(error instanceof McpQueryError);
        assert.doesNotMatch(error.message, /private-key|mcp-gw/);
        return true;
      });
    }
  });

  it("rejects error tool results before using any data or error cursor", async () => {
    for (const result of [
      { isError: true, content: [] },
      { structuredContent: { status: "error", data: { nextCursor: "error-v1:x" }, error: { message: "private-key" } } },
      { content: [{ type: "text", text: "private-key" }] },
      { structuredContent: { status: "success", data: null } },
    ]) {
      const request: typeof fetch = async (_url, init) => Response.json({ jsonrpc: "2.0", id: JSON.parse(String(init?.body)).id, result });
      const client = new DingTalkTableMcp(syncConfig.mcpUrl, signal(), request);
      await assert.rejects(client.queryRecords({}), error => {
        assert(error instanceof McpQueryError);
        assert.doesNotMatch(error.message, /private-key/);
        return true;
      });
    }
  });

  it("cancels stalled requests and tolerates failed session cleanup", async () => {
    const server = mcpServer(() => ({ records: [] }), { session: true });
    const abort = new AbortController();
    const request: typeof fetch = async (input, init) => {
      if (init?.method === "DELETE") throw new Error("session already expired");
      if (JSON.parse(String(init?.body)).method !== "tools/call") return server.request(input, init);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("private-key")), { once: true });
        abort.abort();
      });
    };
    await assert.rejects(new DingTalkWebTaskSource(syncConfig, request).collect(abort.signal), /failed or timed out/);
  });
});
