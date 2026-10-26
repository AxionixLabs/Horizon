import type { Config } from "../../src/config.js";

export const webhookConfig: Config = {
  host: "127.0.0.1", port: 0, dingTalkAccessToken: "main-token", dingTalkSecret: "main-secret", timeoutMs: 500,
  dingTalkZentaoTest: { accessToken: "test-robot-token", secret: "test-robot-secret" },
  zentaoWebhook: { connection: { baseUrl: "http://zentao.test/zentao/", token: "api-secret" }, trustedIps: ["127.0.0.1"],
    groups: [{ name: "app", products: ["18"] }, { name: "web", products: ["12"] }] },
  notificationQueue: { driver: "inline", name: "test", redisUrl: "redis://localhost:6379", attempts: 3, backoffMs: 1, workerConcurrency: 1 },
  storage: { driver: "memory", databaseUrl: "postgres://localhost/test" },
};
export const openedHook = { objectType: "bug", objectID: "42", action: "opened", product: ",999,", project: 0,
  actor: "creator", date: "2026-10-26 12:00:00", text: "Untrusted text [link](http://untrusted.test/)" };
export const rawBug = { id: 42, product: 18, project: 0, title: "连接中断", pri: "1", severity: 2,
  steps: "<p>[步骤]</p><ol><li>连接设备</li><li>切换页面</li></ol><p>[结果]</p><p>连接中断</p><p>[期望]</p><p>保持连接</p>",
  status: "active", assignedTo: "wang", openedBy: "creator", openedDate: "2026-10-26 12:00:00" };
export function zentaoWebhookRequest(overrides: Record<string, unknown> = {}): typeof fetch {
  return async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/bugs/42")) return Response.json({ status: "success", bug: { ...rawBug, ...overrides } });
    if (url.pathname.endsWith("/products")) return Response.json({ status: "success", products: [{ id: 18, name: "NEEWER Home" }, { id: 12, name: "ERPQ7" }] });
    if (url.pathname.endsWith("/users")) return Response.json({ status: "success", users: [
      { id: 1, account: "wang", realname: "王工" }, { id: 2, account: "creator", realname: "测试员" },
      { id: 3, account: "creator-extra", realname: "其他测试" },
    ] });
    throw new Error("Unexpected test request");
  };
}
