import assert from "node:assert/strict";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { SecurityService } from "../../src/security/service.js";
import { rolePermissions } from "../../src/security/types.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";
import type { TestReport } from "../../src/test-reports/types.js";
import type { ZentaoBug } from "../../src/reporting/zentao.js";
import { fixtureStage } from "./release-testing-fixture.js";
import { listenForBrowser } from "./browser-server.js";
import { createAssignmentNotificationModule } from "../../src/release-testing/assignment-module.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";

export const flowTargets = ["home-android", "home-ios", "home-server"];
export function flowActor(id = "root") {
  const role = id === "root" || id === "root2" ? "super_admin" : id === "member" ? "member" : "admin";
  return { kind: "user" as const, id, username: id, displayName: id, roles: [role], groups: [], personnelUserId: id === "root" ? "owner-user" : undefined, permissions: rolePermissions([role]) };
}

/** Real production routes and authorization policy, isolated storage and upstream data. */
export async function releaseFlowHttp(sourceBugs: ZentaoBug[] = [], actors: Readonly<Record<string, ReturnType<typeof flowActor>>> = {}) {
  const repository = new InMemoryReleaseTestingRepository();
  await repository.saveTargets(flowTargets.map((id, index) => ({ id, name: "Neewer Home", kind: index === 2 ? "server" : "app", platform: index === 0 ? "android" : index === 1 ? "ios" : "server", enabled: true })));
  await repository.savePersonnel([{ id: "owner-person", name: "负责人", userId: "owner-user", enabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]);
  const reports = new InMemoryTestReportRepository();
  let sourceFails = false;
  const app = createRelayApplication([createReleaseTestingModule(repository), createAssignmentNotificationModule(repository, new InMemoryNotificationTaskRepository(), { enabled: false }), createTestReportsModule({ releaseRepository: repository, repository: reports, zentao: { baseUrl: "https://zentao.test/", async bugs() { if (sourceFails) throw new Error("source unavailable"); return structuredClone(sourceBugs); } } })]);
  const policy = new SecurityService(loadAuthConfig({}));
  app.setAuthenticator({ authenticate: async request => { const id = typeof request.headers["x-test-actor"] === "string" ? request.headers["x-test-actor"] : "root"; return actors[id] ?? flowActor(id); }, authorize: (user, route) => policy.authorize(user, route) });
  await app.initialize();
  const server = createRelayHttpServer({ access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  async function raw(path: string, method = "GET", body?: unknown, actor = "root") {
    return fetch(base + path, { method, headers: { "content-type": "application/json", "x-test-actor": actor }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  async function json<T>(path: string, method = "GET", body?: unknown, actor = "root", status = 200): Promise<T> {
    const response = await raw(path, method, body, actor);
    const data: unknown = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
    return data as T;
  }
  const project = await json<{ id: string }>("/api/v1/management/projects", "POST", { name: "Neewer Home", owner: "负责人", targets: flowTargets }, "root", 201);
  const read = async (id: string) => {
    const detail = await json<{ task: ReleaseCandidate }>(`/api/v1/management/tasks/${id}`);
    return detail.task;
  };
  const create = (targets = flowTargets, title = "发布全链路验收") => json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: project.id, title, owner: "负责人", assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] }, linkedTargets: targets }, "root", 201);
  const update = (id: string, body: unknown, actor = "root", status = 200) => json<ReleaseCandidate>(`/api/v1/management/tasks/${id}`, "PATCH", body, actor, status);
  const advance = async (id: string, status = 200, actor = "root", targetId?: string) => {
    const task = await read(id);
    const targets = targetId ? [targetId] : fixtureStage(task).current.map(value => value.targetId);
    let result = task;
    for (const target of (targets.length ? targets : [""])) {
      result = await json<ReleaseCandidate>(`/api/v1/management/tasks/${id}/advance`, "POST", { targetId: target, expectedUpdatedAt: (await read(id)).updatedAt }, actor, status);
      if (status !== 200) break;
    }
    return result;
  };
  const generate = async (id: string, status = 201, actor = "root", targetIds?: string[]) => json<TestReport>("/api/v1/test-reports", "POST", { candidateId: id, targetIds: targetIds ?? (await read(id)).linkedTargets }, actor, status);
  const submit = async (id: string, actor = "root", status = 200) => json<TestReport>(`/api/v1/test-reports/${id}/submit`, "POST", { expectedRevision: (await json<TestReport>(`/api/v1/test-reports/${id}`)).reviewRevision ?? 0 }, actor, status);
  const sign = async (id: string, actor: string, status = 200) => json<TestReport>(`/api/v1/test-reports/${id}/sign`, "POST", { expectedReviewRevision: (await json<TestReport>(`/api/v1/test-reports/${id}`)).reviewRevision ?? 0 }, actor, status);
  return { base, repository, reports, project, json, raw, read, create, update, advance, generate, submit, sign, setSourceFailure: (value: boolean) => { sourceFails = value; }, async close() { await app.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } };
}
