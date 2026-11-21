import assert from "node:assert/strict";
import { it } from "node:test";
import { DingTalkContactMcp } from "../../src/integrations/dingtalk-contact-mcp.js";

it("normalizes labeled DingTalk contact candidates and keeps the legacy ID resolver", async () => {
  const calls: string[] = [];
  const request: typeof fetch = async (_input, init) => {
    if (init?.method === "DELETE") { calls.push("DELETE"); return new Response(null, { status: 200 }); }
    const body = JSON.parse(String(init?.body)) as { id?: number; method?: string; params?: { name?: string } };
    calls.push(body.method ?? "");
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } }, { headers: { "Mcp-Session-Id": "contact-session" } });
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (body.params?.name === "search_user_by_key_word") return Response.json({ jsonrpc: "2.0", id: body.id, result: { structuredContent: {
      candidates: [
        { userId: "u-1", name: "林泽", departmentName: "质量中心", positionName: "测试工程师", jobNumber: "A001" },
        { userId: "u-1", name: "重复记录" },
        { userId: "u-2", name: "林泽", deptName: "研发中心", title: "后端工程师" },
      ],
    } } });
    throw new Error("unexpected DingTalk request");
  };
  const client = new DingTalkContactMcp("https://mcp-gw.dingtalk.com/server/contact?key=test", AbortSignal.timeout(5_000), request);
  await client.initialize();
  assert.deepEqual(await client.searchUsersByName("林泽"), [
    { userId: "u-1", name: "林泽", department: "质量中心", position: "测试工程师", jobNumber: "A001" },
    { userId: "u-2", name: "林泽", department: "研发中心", position: "后端工程师" },
  ]);
  assert.deepEqual(await client.searchUserIdsByName("林泽"), ["u-1", "u-2"]);
  await client.close();
  assert.ok(calls.includes("DELETE"));
});
