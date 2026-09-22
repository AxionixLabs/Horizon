import type { Config } from "../../src/config.js";
import type { QaReportConfig } from "../../src/reporting/config.js";
import type { QaReportJob } from "../../src/reporting/service.js";
import type { QaData } from "../../src/reporting/snapshot.js";
import { ZentaoClient, type ZentaoBug } from "../../src/reporting/zentao.js";

export const qaSettings: QaReportConfig = { enabled: true, profile: "web", baseUrl: "http://zentao.test/zentao/",
  token: "private-token", products: ["12", "14"], publicUrl: "http://relayhub.test" };
export const qaAt = (date = "2026-09-22") => new Date(`${date}T17:30:00+08:00`);
export function qaBug(id: number, overrides: Partial<ZentaoBug> = {}): ZentaoBug {
  return { id, product: 12, title: `问题 ${id}`, priority: 2, status: "active", resolution: "", owner: "测试用户",
    ownerAccount: "tester", openedAt: Date.parse("2026-09-01T01:00:00Z"), ...overrides };
}
export function qaData(bugs = [qaBug(1)]): QaData {
  return [{ product: { id: 12, name: "ERPQ7" }, bugs: bugs.filter(bug => bug.product === 12) },
    { product: { id: 14, name: "SZQ8WMS" }, bugs: bugs.filter(bug => bug.product === 14) }];
}
export function qaClient(data: () => QaData): ZentaoClient {
  const client = new ZentaoClient(qaSettings);
  client.products = async () => data().map(group => group.product);
  client.bugs = async id => structuredClone(data().find(group => group.product.id === id)!.bugs);
  return client;
}
export function qaJob(date = "2026-09-22"): QaReportJob {
  return { scheduledAt: qaAt(date).getTime(), attemptsMade: 0, maxAttempts: 3, async save(event) { this.event = event; } };
}
export const qaAppConfig: Config = { host: "127.0.0.1", port: 0, dingTalkAccessToken: "main-token", dingTalkSecret: "main-secret",
  dingTalkApp: { accessToken: "app-token", secret: "app-secret" }, dingTalkWeb: { accessToken: "web-token", secret: "web-secret" },
  timeoutMs: 500, storage: { driver: "memory", databaseUrl: "postgres://unused/test" },
  notificationQueue: { driver: "inline", name: "qa-test", redisUrl: "redis://unused", attempts: 3, backoffMs: 1, workerConcurrency: 1 },
  qaReport: { ...qaSettings, enabled: false, profile: "app" }, webQaReport: { ...qaSettings, enabled: false } };
