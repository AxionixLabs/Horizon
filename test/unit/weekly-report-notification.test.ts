import assert from "node:assert/strict";
import { it } from "node:test";
import { InMemoryWeeklyReportRepository } from "../../src/weekly-report/repository.js";
import { DingTalkUserConnectorChannel } from "../../src/notifications/channels/dingtalk-user-connector.js";

it("resolves the exact DingTalk user and sends a weekreport connector payload", async () => {
  const sent: Record<string, unknown>[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "DELETE") return new Response(null, { status: 200 });
    const body = JSON.parse(String(init?.body));
    if (url === "https://mcp-gw.dingtalk.com/server/contact?key=private") {
      if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id,
        result: { protocolVersion: "2025-03-26" } }, { headers: { "Mcp-Session-Id": "contact-session" } });
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (body.params?.name === "search_user_by_key_word") return Response.json({ jsonrpc: "2.0", id: body.id,
        result: { structuredContent: { userId: ["ding-user-1"] } } });
      if (body.params?.name === "get_user_info_by_user_ids") return Response.json({ jsonrpc: "2.0", id: body.id,
        result: { structuredContent: { result: [{ orgEmployeeModel: {
          orgUserId: "ding-user-1", orgUserName: "张三", orgTitle: "测试工程师",
          depts: [{ deptPathName: "质量中心" }],
        } }] } } });
    }
    assert.equal(url, "https://connector.dingtalk.com/webhook/flow/weekreport");
    sent.push(body);
    return Response.json({ errcode: 0 });
  };
  const channel = new DingTalkUserConnectorChannel("https://connector.dingtalk.com/webhook/flow/weekreport",
    "https://mcp-gw.dingtalk.com/server/contact?key=private", 5_000, "dingtalk-weekly-report-connector", request);
  const receipt = await channel.send({ title: "周报 MCP 连接失效", markdown: "连接失效", data: {
    schemaVersion: 1, source: "relayhub", eventType: "weekreport", level: "warning", title: "周报 MCP 连接失效",
    content: "张三 你的周报 MCP 连接在 14:00 检查时已失效，请在 16:30 前打开周报页面扫码更新。", userName: "张三", connectionId: "connection-1",
    failureStartedAt: "2026-11-14T02:55:00.000Z", stage: "check_14",
  } }, { id: "weekly-report-mcp-event", type: "weekly_report_mcp_failure", source: "dingtalk_table",
    occurredAt: "2026-11-14T03:00:00.000Z", dedupKey: "weekly-report-mcp-event", payload: {} });
  assert.equal(receipt.status, "sent");
  assert.equal(receipt.channel, "dingtalk-weekly-report-connector");
  assert.deepEqual(sent[0], {
    schemaVersion: 1, source: "relayhub", eventType: "weekreport", eventId: "weekly-report-mcp-event",
    occurredAt: "2026-11-14T03:00:00.000Z", level: "warning", title: "周报 MCP 连接失效",
    content: "张三 你的周报 MCP 连接在 14:00 检查时已失效，请在 16:30 前打开周报页面扫码更新。", userId: "ding-user-1", userName: "张三",
    connectionId: "connection-1", failureStartedAt: "2026-11-14T02:55:00.000Z", stage: "check_14",
  });
  assert.doesNotMatch(JSON.stringify(sent), /mcp-gw|private/);
});

it("deduplicates one failure cycle, retries before acceptance, and clears after recovery", async () => {
  const repository = new InMemoryWeeklyReportRepository();
  await repository.saveConnection({ id: "connection-1", name: "张三", group: "AI组", position: "AI测试",
    encryptedUrl: "encrypted", createdAt: "now", updatedAt: "now" });
  const first = await repository.beginMcpFailure("connection-1", "connection_unavailable", "check_14", "2026-11-14T03:00:00.000Z");
  assert.equal(first.shouldNotify, true);
  await repository.markMcpFailureNotified("connection-1", "connection_unavailable", "check_14", "2026-11-14T03:01:00.000Z");
  const duplicate = await repository.beginMcpFailure("connection-1", "connection_unavailable", "check_14", "2026-11-14T03:15:00.000Z");
  assert.equal(duplicate.shouldNotify, false);
  const final = await repository.beginMcpFailure("connection-1", "connection_unavailable", "writeback_1630", "2026-11-14T03:30:00.000Z");
  assert.equal(final.shouldNotify, true);
  await repository.markMcpFailureNotified("connection-1", "connection_unavailable", "writeback_1630", "2026-11-14T03:31:00.000Z");
  assert.equal((await repository.beginMcpFailure("connection-1", "connection_unavailable", "writeback_1630", "2026-11-14T03:45:00.000Z")).shouldNotify, false);
  await repository.clearMcpFailure("connection-1");
  assert.equal((await repository.beginMcpFailure("connection-1", "connection_unavailable", "check_14", "2026-11-14T04:00:00.000Z")).shouldNotify, true);
});
