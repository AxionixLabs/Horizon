import assert from "node:assert/strict";
import { it } from "node:test";
import { createHeaderModel, selectWorkspace } from "../../frontend/features/testing/workspace-model.js";
import { moduleDestination, moduleEntries } from "../../frontend/app/module-navigation.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { rolePermissions } from "../../src/security/types.js";

async function fixture() {
  const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
  await service.saveTargets([
    { id: "ios", name: "Home", kind: "app", platform: "ios", enabled: true },
    { id: "android", name: "Home", kind: "app", platform: "android", enabled: true },
    { id: "web", name: "ERP", kind: "server", platform: "server", enabled: true },
  ]);
  const projects = (await service.board()).projects;
  const home = projects.find(project => project.name === "Home")!, web = projects.find(project => project.name === "ERP")!;
  await service.updateProject(web.id, { business: "web" });
  const multi = await service.createCandidate({ projectId: home.id, title: "多平台任务", owner: "测试", linkedTargets: ["ios", "android"] });
  const ios = await service.createCandidate({ projectId: home.id, title: "iOS任务", owner: "测试", linkedTargets: ["ios"] });
  const server = await service.createCandidate({ projectId: web.id, title: "ERP任务", owner: "测试", linkedTargets: ["web"] });
  return { board: await service.board(), home, web, multi, ios, server };
}

it("uses the same business, project and platform selection for tasks and counts", async () => {
  const { board, home, multi, ios, server } = await fixture();
  assert.equal(selectWorkspace(board, { kind: "all" }, "").visibleItems.length, 3);
  const app = selectWorkspace(board, { kind: "business", business: "app" }, "");
  assert.equal(app.title, "App");
  assert.deepEqual(app.items.map(task => task.id), [multi.id, ios.id]);
  assert.equal(app.platformCounts.get("ios"), 2);
  assert.equal(app.platformCounts.get("android"), 1);
  assert.deepEqual(selectWorkspace(board, { kind: "project", projectId: home.id }, "android").visibleItems.map(task => task.id), [multi.id]);
  const web = selectWorkspace(board, { kind: "business", business: "web" }, "ios");
  assert.equal(web.platform, "", "a platform absent from the scope is cleared");
  assert.deepEqual(web.visibleItems.map(task => task.id), [server.id]);
  assert.equal(web.stats.active, 1);
  const empty = selectWorkspace(board, { kind: "business", business: "community" }, "");
  assert.equal(empty.title, "家园");
  assert.deepEqual(empty.visibleItems, []);
  assert.equal(empty.stats.progress, 0);
});

it("falls back from removed projects and never retains an invalid platform after refresh", async () => {
  const { board, home } = await fixture();
  const removed = { ...board, projects: board.projects.filter(project => project.id !== home.id) };
  assert.deepEqual(selectWorkspace(removed, { kind: "project", projectId: home.id }, "").scope, { kind: "all" });
  const noIos = { ...board, targets: board.targets.filter(target => target.id !== "ios") };
  assert.equal(selectWorkspace(noIos, { kind: "project", projectId: home.id }, "ios").platform, "");
});

it("projects only display data, keeps real identifiers, counts once and leaves source records untouched", async () => {
  const { board, home, multi, ios } = await fixture();
  multi.progressStatus = "paused";
  ios.progressStatus = "blocked";
  board.candidates = [multi, ios, ...Array.from({ length: 26 }, (_, index) => ({ ...multi, id: `more-${index}`, progressStatus: "in-progress" as const }))];
  const before = structuredClone(board);
  const model = createHeaderModel(board), project = model.projects.find(project => project.id === home.id)!;
  assert.equal(project.taskCount, 28);
  assert.equal(project.pausedCount, 1);
  assert.equal(project.blockedCount, 1);
  assert.equal(project.signals.length, 24, "display markers are bounded independently of the total");
  assert.deepEqual(project.signals[0], { id: multi.id, status: "paused" });
  assert.equal(model.businesses.find(business => business.id === "app")?.taskCount, 28);
  assert.equal(model.businesses.length, 5);
  assert.equal("owner" in project.signals[0]!, false);
  assert.equal("attachments" in model, false);
  assert.equal("targets" in project, false);
  assert.deepEqual(board, before);
  const renamed = createHeaderModel({ ...board, projects: [...board.projects].reverse().map(item => ({ ...item, name: "新名称" })) });
  assert.deepEqual(renamed.projects.find(item => item.id === home.id)?.signals, project.signals);
  assert.equal(renamed.projects.find(item => item.id === home.id)?.name, "新名称");
});

it("resolves registered navigation by current permissions and rejects external or mismatched remembered paths", () => {
  const member = rolePermissions(["member"]), admin = rolePermissions(["admin"]);
  assert.equal(moduleEntries(member).find(entry => entry.id === "settings")?.available, false);
  assert.equal(moduleDestination("settings", member), undefined);
  assert.equal(moduleDestination("settings", admin), "#settings");
  assert.equal(moduleDestination("plants", admin), undefined);
  assert.equal(moduleDestination("weekly", admin), undefined);
  assert.equal(moduleDestination("weekly", [...admin, "weekly-report:read"], { weekly: "#weekly?view=preview" }), "#weekly?view=preview");
  for (const path of ["https://example.org/", "javascript:alert(1)", "#settings", "//example.org/"]) {
    assert.equal(moduleDestination("tasks", member, { tasks: path }), "#tasks");
  }
  assert.equal(moduleDestination("home", member, { home: "#unregistered" }), "#home");
  assert.equal(moduleDestination("tasks", member, { tasks: "#execution" }), "#execution");
});
