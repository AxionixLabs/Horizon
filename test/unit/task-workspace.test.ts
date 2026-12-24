import assert from "node:assert/strict";
import { it } from "node:test";
import { attentionQueue, taskAttention } from "../../frontend/features/testing/task-attention-model.js";
import { selectWorkspace } from "../../frontend/features/testing/workspace-model.js";
import { createHeaderModel } from "../../frontend/features/testing/header-model.js";
import { createHeaderVisualIdentity } from "../../frontend/features/task-header/visual-identity.js";
import { moduleDestination, moduleEntries, visibleModules } from "../../frontend/app/module-navigation.js";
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
  const empty = selectWorkspace(board, { kind: "business", business: "productivity" }, "");
  assert.equal(empty.title, "效能平台");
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
  board.candidates = [multi, ios, ...Array.from({ length: 26 }, (_, index) => ({ ...structuredClone(multi), id: `more-${index}` }))];
  multi.targetProgress!.ios!.currentProgress = "test-running";
  multi.targetProgress!.ios!.progressStatus = "paused";
  ios.targetProgress!.ios!.currentProgress = "test-running";
  ios.targetProgress!.ios!.progressStatus = "blocked";
  const before = structuredClone(board);
  const model = createHeaderModel(board), project = model.projects.find(project => project.id === home.id)!;
  assert.equal(project.taskCount, 28);
  assert.equal(project.pausedCount, 1);
  assert.equal(project.blockedCount, 1);
  assert.equal(project.signals.length, 24, "display markers are bounded independently of the total");
  assert.deepEqual(project.signals[0], { id: multi.id, status: "paused" });
  assert.equal(model.businesses.find(business => business.id === "app")?.taskCount, 28);
  assert.equal(model.businesses.length, 3);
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
  assert.equal(moduleEntries(admin).find(entry => entry.id === "settings")?.available, false);
  assert.equal(moduleDestination("settings", admin), undefined);
  assert.equal(moduleDestination("settings", rolePermissions(["super_admin"])), "#settings");
  for (const permissions of [member, admin, []]) {
    assert.equal(visibleModules(permissions).some(module => module.id === "plants"), false);
    assert.equal(visibleModules(permissions).some(module => module.id === "settings"), true, "other locked navigation remains visible");
    assert.equal(moduleEntries(permissions).find(entry => entry.id === "plants")?.available, false);
    assert.equal(moduleDestination("plants", permissions, { plants: "#plants?view=overview" }), undefined);
  }
  for (const permissions of [rolePermissions(["super_admin"]), [...member, "plants:read"], [...admin, "plants:read"]]) {
    assert.equal(visibleModules(permissions).some(module => module.id === "plants"), true);
    assert.equal(moduleEntries(permissions).find(entry => entry.id === "plants")?.available, true);
    assert.equal(moduleDestination("plants", permissions), "#plants");
    assert.equal(moduleDestination("plants", permissions, { plants: "#plants?view=overview" }), "#plants?view=overview");
    assert.equal(moduleDestination("plants", permissions, { plants: "#settings" }), "#plants");
  }
  for (const permissions of [member, admin]) {
    assert.equal(moduleDestination("assets", permissions), "#assets");
    assert.equal(moduleDestination("assets", permissions, { assets: "#assets?view=overview" }), "#assets?view=overview");
    assert.equal(moduleDestination("assets", permissions, { assets: "#settings" }), "#assets");
  }
  const guest = rolePermissions(["guest"]);
  assert.deepEqual(visibleModules(guest).map(module => module.id), ["assets"]);
  assert.equal(moduleDestination("assets", guest), "#assets");
  assert.equal(moduleDestination("tasks", guest), undefined);
  assert.equal(moduleDestination("settings", guest), undefined);
  assert.equal(moduleDestination("assets", []), undefined);
  assert.equal(moduleDestination("weekly", admin), undefined);
  for (const path of ["https://example.org/", "javascript:alert(1)", "#settings", "//example.org/"]) {
    assert.equal(moduleDestination("tasks", member, { tasks: path }), "#tasks");
  }
  assert.equal(moduleDestination("home", member, { home: "#unregistered" }), "#home");
  assert.equal(moduleDestination("tasks", member, { tasks: "#execution" }), "#execution");
});

it("keeps visual identities stable across refreshes, renames, sorting, business moves and logo changes", async () => {
  const { board, home } = await fixture();
  const initial = createHeaderModel(board).projects.find(project => project.id === home.id)!;
  const refreshed = structuredClone(board);
  refreshed.projects.reverse();
  const project = refreshed.projects.find(project => project.id === home.id)!;
  project.name = "新的项目名称";
  project.business = "productivity";
  project.logoDataUrl = "data:image/png;base64,AAAA";
  refreshed.candidates = [];
  refreshed.projects.unshift({ ...project, id: "new-project" });
  const moved = createHeaderModel(refreshed).projects.find(item => item.id === home.id)!;
  assert.deepEqual(moved.visualIdentity, initial.visualIdentity);
  assert.equal(moved.business, "productivity");
  assert.equal(moved.logoDataUrl, project.logoDataUrl);
  assert.equal(moved.taskCount, 0);
  assert.deepEqual(createHeaderModel({ projects: [project], candidates: [] }).projects[0]!.visualIdentity, initial.visualIdentity, "identity is independent of its neighbours");
  assert.deepEqual(createHeaderVisualIdentity("hello"), { version: 1, seed: 1335831723 }, "version 1 must remain stable across releases");
  assert.notDeepEqual(createHeaderVisualIdentity("😀"), createHeaderVisualIdentity("😁"), "all UTF-16 units participate");
  for (const id of ["home", "studio", "项目一", "项目二", "9d810c48-1a0f-4000-8200-000000000001"]) {
    const { seed } = createHeaderVisualIdentity(id);
    assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff);
  }
});

it("counts completed stages awaiting advancement per task and surfaces blocked completion", async () => {
  const { board, home, multi, ios } = await fixture();
  board.candidates = [multi, ios];
  const android = multi.targetProgress!.android!, apple = multi.targetProgress!.ios!;
  android.currentProgress = "pre-release-running";
  android.progressStatus = "completed";
  multi.currentProgress = "test-ready";
  const project = () => createHeaderModel(board).projects.find(item => item.id === home.id)!;
  assert.equal(project().readyCount, 1, "overview does not hide a later completed platform");
  apple.currentProgress = "test-running";
  apple.progressStatus = "completed";
  assert.equal(project().readyCount, 1, "two ready platforms still count once");
  ios.targetProgress!.ios!.currentProgress = "install-running";
  ios.targetProgress!.ios!.progressStatus = "completed";
  assert.equal(project().readyCount, 2);
  board.candidates = [multi];
  android.blockers = ["遗留阻塞"];
  apple.progressStatus = "in-progress";
  assert.equal(project().readyCount, 0, "completion with a blocker cannot advertise advancement");
  assert.equal(project().blockedCount, 1, "completion with a blocker remains visible as attention");
  assert.deepEqual(taskAttention(multi).map(signal => signal.kind), ["blocked"]);
  android.currentProgress = "release-flow";
  for (const releaseState of ["pending-signature", "pending-release", "launched", "report-preparation"] as const) {
    android.releaseState = releaseState;
    assert.equal(project().readyCount, 0, `${releaseState} belongs to the report flow, not this queue`);
  }
});

it("filters attention by the actual platform and deduplicates mixed-state tasks without modifying them", async () => {
  const { board, multi, ios } = await fixture();
  multi.targetProgress!.android!.currentProgress = "test-running";
  multi.targetProgress!.android!.progressStatus = "paused";
  multi.targetProgress!.ios!.currentProgress = "pre-release-running";
  multi.targetProgress!.ios!.progressStatus = "completed";
  ios.targetProgress!.ios!.currentProgress = "test-running";
  ios.targetProgress!.ios!.progressStatus = "blocked";
  multi.linkedTargets.push("ios");
  board.candidates = [multi, ios];
  const before = structuredClone(board);
  assert.deepEqual(taskAttention(multi).map(signal => signal.kind), ["ready", "paused"]);
  const all = attentionQueue(board, board.candidates);
  assert.deepEqual(all.map(entry => entry.task.id), [ios.id, multi.id], "blocked tasks take precedence without changing board order");
  const android = attentionQueue(board, board.candidates, "android");
  assert.equal(android.length, 1);
  assert.deepEqual(android[0]!.signals.map(signal => signal.kind), ["paused"]);
  assert.equal(attentionQueue(board, board.candidates, "macos").length, 0);
  const project = createHeaderModel(board).projects.find(project => project.id === multi.projectId)!;
  assert.equal(project.attentionCount, 2, "a task with two different alerts still counts once");
  assert.equal(project.readyCount, 1);
  assert.equal(project.pausedCount, 1);
  assert.deepEqual(board, before);
});

it("ignores unlinked and missing platform records and never infers attention from overview metadata", async () => {
  const { board, home, multi } = await fixture();
  board.candidates = [multi];
  multi.currentProgress = "release-flow";
  multi.releaseState = "pending-signature";
  multi.progressStatus = "blocked";
  const android = multi.targetProgress!.android!;
  android.currentProgress = "release-flow";
  android.releaseState = "pending-signature";
  android.progressStatus = "paused";
  multi.linkedTargets = ["ios", "missing"];
  const project = () => createHeaderModel(board).projects.find(item => item.id === home.id)!;
  assert.equal(project().taskCount, 1);
  assert.equal(project().readyCount, 0);
  assert.equal(project().blockedCount, 0);
  assert.equal(project().pausedCount, 0);
  multi.linkedTargets = [];
  assert.equal(project().readyCount, 0);
  multi.linkedTargets = ["android"];
  multi.targetProgress = undefined;
  assert.equal(project().readyCount, 0);
});

it("aggregates attention across all linked platforms and keeps full counts beyond the marker budget", async () => {
  const { board, home, multi } = await fixture();
  board.candidates = Array.from({ length: 30 }, (_, index) => ({ ...structuredClone(multi), id: `task-${index}` }));
  const last = board.candidates.at(-1)!;
  last.targetProgress!.ios!.currentProgress = "test-running";
  last.targetProgress!.ios!.progressStatus = "completed";
  const first = board.candidates[0]!;
  first.targetProgress!.ios!.currentProgress = "test-running";
  first.targetProgress!.ios!.progressStatus = "blocked";
  first.targetProgress!.android!.currentProgress = "pre-release-running";
  first.targetProgress!.android!.progressStatus = "paused";
  const before = structuredClone(board);
  const model = createHeaderModel(board), project = model.projects.find(item => item.id === home.id)!;
  assert.equal(project.readyCount, 1, "readiness count is not limited to visible markers");
  assert.equal(project.blockedCount, 1);
  assert.equal(project.pausedCount, 1, "a different platform can be paused in the same task");
  assert.deepEqual(project.signals[0], { id: first.id, status: "blocked" }, "blocked takes display priority without erasing paused count");
  assert.equal(project.signals.length, 24);
  assert.equal(project.taskCount, 30);
  assert.equal(model.taskCount, 30);
  assert.deepEqual(board, before);
  assert.deepEqual(Object.keys(project).sort(), ["id", "name", "business", "logoDataUrl", "visualIdentity", "planet", "launchUrl", "taskCount", "blockedCount", "pausedCount", "readyCount", "attentionCount", "signals"].sort(), "only the display projection reaches scenes");
});

it("keeps empty projects and business groups available without fabricating projects or task signals", async () => {
  const { board } = await fixture();
  const empty = createHeaderModel({ projects: [], candidates: [] });
  assert.equal(empty.taskCount, 0);
  assert.deepEqual(empty.projects, []);
  assert.equal(empty.businesses.length, 3);
  assert.ok(empty.businesses.every(business => business.taskCount === 0 && business.projectIds.length === 0));
  const model = createHeaderModel({ projects: board.projects, candidates: [] });
  assert.ok(model.projects.every(project => project.taskCount === 0 && project.readyCount === 0 && project.signals.length === 0 && project.visualIdentity));
  assert.deepEqual(model.projects.map(project => project.id), board.projects.map(project => project.id));
});
