import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { appendTarget, initialCrop, moveCrop, reorderBusinessProjects, reorderTargets } from "../../frontend/features/settings/platform-model.js";

it("preserves target storage identity after renaming and reorders only the complete project scope", async () => {
  const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
  await service.saveTargets([
    { id: "ios", name: "Home", kind: "app", platform: "ios", enabled: true },
    { id: "windows", name: "Studio", kind: "pc", platform: "windows", enabled: true },
    { id: "android", name: "Home", kind: "app", platform: "android", enabled: false },
  ]);
  let board = await service.board();
  const home = board.projects.find(item => item.name === "Home")!;
  await service.renameProject(home.id, "Home 新名称");
  board = await service.board();
  const targets = appendTarget(board, "Home 新名称", "macos", home.id);
  assert.equal(targets.at(-1)?.name, "Home");
  await service.saveTargets(targets);
  assert.equal((await service.board()).projects.length, 2);
  assert.throws(() => appendTarget(board, "Home 新名称", "ios"), /已包含/);
  assert.throws(() => appendTarget(board, "删除的项目", "ios", "missing"), /不存在/);
  assert.throws(() => appendTarget(board, " ", "ios"), /请输入/);
  const ordered = reorderTargets(board, home.id, "android", "ios")!;
  const otherIndex = board.targets.findIndex(item => item.id === "windows");
  assert.equal(ordered[otherIndex]?.id, "windows");
  assert.deepEqual(ordered.filter(item => item.name === "Home").map(item => item.id), ["android", "ios"]);
  assert.equal(ordered.find(item => item.id === "android")?.enabled, false);
  assert.equal(reorderTargets(board, home.id, "windows", "ios"), undefined);
  assert.equal(reorderTargets(board, home.id, "ios", "ios"), undefined);
});

it("keeps every crop inside the image and prevents inverted or empty selections", () => {
  for (const corner of ["", "nw", "ne", "sw", "se"]) {
    for (const x of [-10, -.5, 0, .5, 10]) for (const y of [-10, -.5, 0, .5, 10]) {
      const crop = moveCrop(initialCrop(), x, y, corner);
      assert.ok(crop.x >= 0 && crop.y >= 0 && crop.width >= .079999 && crop.height >= .079999);
      assert.ok(crop.x + crop.width <= 1.000001 && crop.y + crop.height <= 1.000001);
    }
  }
});

it("reorders a business without dropping or moving hidden projects", async () => {
  const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
  const a = await service.createProject({ name: "A", owner: "tester" });
  const b = await service.createProject({ name: "B", owner: "tester", business: "web" });
  const c = await service.createProject({ name: "C", owner: "tester" });
  const d = await service.createProject({ name: "D", owner: "tester", business: "productivity" });
  const board = await service.board();
  const order = reorderBusinessProjects(board, "app", c.id, a.id)!;
  assert.deepEqual(order, [c.id, b.id, a.id, d.id]);
  assert.deepEqual((await service.reorderProjects(order)).map(project => project.id), order);
  assert.equal(reorderBusinessProjects(board, "app", b.id, a.id), undefined);
  assert.equal(reorderBusinessProjects(board, "app", a.id, a.id), undefined);
  assert.deepEqual(reorderBusinessProjects(board, "", d.id, a.id), [d.id, a.id, b.id, c.id]);
});

it("builds React views directly without the obsolete script/template adapter", async () => {
  const [config, entry, workspace] = await Promise.all([readFile("vite.config.ts", "utf8"), readFile("frontend/main.tsx", "utf8"), readFile("frontend/features/testing/TestingWorkspace.tsx", "utf8")]);
  assert.doesNotMatch(config + entry + workspace, /virtual:workbench|mountWorkbench|innerHTML|legacy-workbench/);
  assert.match(entry, /foundation\.css/);
  assert.match(workspace, /<PlatformSettings/);
});
