import { webhookConfig, zentaoWebhookRequest } from "./zentao-webhook-fixture.js";
export const taskConfig = { ...webhookConfig, zentaoWebhook: { ...webhookConfig.zentaoWebhook!, tasks: { projects: [40, 29], ocr: true },
  connectorUrl: "https://connector.dingtalk.com/webhook/flow/test" } };
export const rawTask = { id: 932, project: 40, execution: 41, story: 0, name: "接入新设备", type: "request", status: "wait", pri: 1,
  openedBy: "creator", assignedTo: "wang", openedDate: "2026-10-26 12:00:00", deadline: "2026-11-01",
  desc: "<p>支持设备连接与控制</p>", files: [] };
export const taskHook = { objectType: "task", objectID: 932, action: "opened", project: 999 };
export function taskRequest(overrides: Record<string, unknown> = {}): typeof fetch {
  const fallback = zentaoWebhookRequest();
  return async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/tasks/932")) return Response.json({ status: "success", task: { ...rawTask, ...overrides } });
    if (url.pathname.endsWith("/projects/40")) return Response.json({ status: "success", project: { id: 40, name: "NEEWER Home" } });
    return fallback(input, init);
  };
}
