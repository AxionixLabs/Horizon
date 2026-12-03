import { randomUUID } from "node:crypto";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { createOvertimeModule } from "../../src/overtime/module.js";
import { InMemoryOvertimeRepository } from "../../src/overtime/repository.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import { listenForBrowser } from "./browser-server.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { InMemoryWorkflowRepository } from "../../src/workflows/repository.js";
import { PersonalTaskFacts } from "../../src/work-facts/task-activity.js";
import { loadAiConfig } from "../../src/ai/config.js";
import type { WorkModel } from "../../src/workflows/types.js";
import type { AiTextRequest } from "../../src/ai/types.js";
import { createAiSettingsModule } from "../../src/ai-settings/module.js";
import { AiSettingsService } from "../../src/ai-settings/service.js";
import { InMemoryAiSettingsRepository } from "../../src/ai-settings/repository.js";
import { overtimeDraftCapability } from "../../src/overtime/draft-module.js";

export const overtimePassword = "overtime-fixture-password";
export const overtimeInput = (patch: Record<string, unknown> = {}) => ({ date: "2026-12-01", content: "完成开发调试", outcome: "流程闭环", periods: [{ start: "18:45", end: "20:45", nextDay: false }], rest: 0, revision: 0, ...patch });
export async function overtimeFixture(options: { model?: WorkModel; enabled?: boolean } = {}) {
  const accounts = new InMemorySecurityRepository(), repository = new InMemoryOvertimeRepository();
  const security = new SecurityService({ sessionTtlMs: 3_600_000, cookieName: "overtime_session", secureCookie: false }, accounts);
  const users = Object.fromEntries(["root", "admin", "member", "second", "locked"].map(username => [username, newAuthUser({ username, displayName: username === "member" || username === "second" ? "同名人员" : username, roles: [username === "root" ? "super_admin" : username === "admin" ? "admin" : "member"], passwordHash: hashPassword(overtimePassword), active: true })]));
  for (const user of Object.values(users)) {
    if (user.username !== "root") user.personnelUserId = `personnel:${user.id}`;
    await accounts.saveUser(user);
  }
  const group = await security.createGroup("加班清单成员", "", ["overtime:read"]);
  await security.updateGroup(group.id, { memberIds: [users.admin!.id, users.member!.id, users.second!.id] });
  const tasks = new InMemoryReleaseTestingRepository(), workflows = new InMemoryWorkflowRepository();
  const ai = loadAiConfig({ AI_ENABLED: "true", AI_API_KEY: "fixture-only" });
  const aiSettingsRepository = new InMemoryAiSettingsRepository(), aiSettings = new AiSettingsService(aiSettingsRepository, [overtimeDraftCapability(() => ai.enabled)]);
  await aiSettingsRepository.save("overtime.draft", Boolean(options.enabled), 0, "根据当天真实进度，简短起草内容及阶段性产物。");
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(tasks), createAiSettingsModule(aiSettings), createOvertimeModule(repository,
    { ai, settings: aiSettings, repository: workflows, facts: new PersonalTaskFacts(tasks), resolvePrincipal: id => security.resolvePrincipal(id) })]).setAuthenticator(security);
  app.capabilities.register({ name: "ai.text.generate", description: "Isolated test model", access: "action", inputSchema: {}, execute: (input, context) => {
    if (!options.model) throw new Error("unexpected model call");
    return options.model(input as AiTextRequest, context?.signal ?? AbortSignal.timeout(10000));
  } });
  await app.initialize(); const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app), base = await listenForBrowser(server);
  const cookies: Record<string, string> = {};
  for (const name of Object.keys(users)) cookies[name] = (await security.login(name, overtimePassword)).cookie.split(";")[0]!;
  const call = (path: string, name?: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => fetch(base + path, {
    method, headers: { ...(name ? { cookie: cookies[name]!, "x-platform-actor-id": users[name]!.id } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { base, app, repository, tasks, workflows, aiSettings, aiSettingsRepository, security, accounts, users, group, cookies, call, newId: randomUUID,
    async close() { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
}
