import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import type { DeliveryProject, WorkflowBoard } from "../../src/release-testing/types.js";
import type { GalaxyLinks } from "../../src/release-testing/galaxy-links.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createHeaderModel } from "../../frontend/features/testing/header-model.js";
import { GalaxyModel } from "../../frontend/features/task-header/galaxy/model/model.js";
import { loadReleaseTestingConfig } from "../../src/release-testing/config.js";

it("accepts configured initial destinations for any productivity project and persists overrides by project ID", async () => {
  const f = await releaseFlowHttp();
  try {
    const names = ["Framix", "Memrix", "DeviceMesh", "RelayHub", "DeskFlow", "New Tool"];
    const projects: DeliveryProject[] = [];
    for (const name of names) projects.push(await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name, owner: "负责人", business: "productivity" }, "root", 201));
    const urls = [
      "https://github.com/PlaxtonFlarion/SoftwareCenter/blob/main/Assets/Framix/README.md",
      "https://github.com/PlaxtonFlarion/SoftwareCenter/blob/main/Assets/Memrix/README.md", "http://192.168.2.85/",
      "http://192.168.2.100:8000/toolbox/RelayHub", "http://192.168.2.100:8000/toolbox/deskflow", "",
    ];
    const options = loadReleaseTestingConfig({ GALAXY_PROJECT_LINKS_JSON: JSON.stringify(Object.fromEntries(names.slice(0, 5).map((name, index) => [name, urls[index]]))) });
    await new ReleaseTestingService(f.repository, options).board();
    const board = await f.json<WorkflowBoard>("/api/v1/management/board"), initial = board.galaxyLinks!;
    assert.deepEqual(projects.map(project => initial.projectUrls[project.id]), urls);
    assert.equal(initial.blackHoleUrl, "https://api.appserverx.com/"); assert.equal(initial.supernovaUrl, "https://www.appserverx.com/");
    const scene = new GalaxyModel().update({ model: createHeaderModel(board), scope: { kind: "all" }, entries: [] });
    const tools = scene.find(system => system.id === "productivity")!;
    assert(tools.planets.every(planet => planet.action.kind === "external"));
    assert.equal(tools.planets.at(-1)!.available, false);
    assert(scene.find(system => system.id === "app")!.planets.every(planet => planet.action.kind === "project"));
    const updated = await f.json<GalaxyLinks>("/api/v1/management/galaxy-links", "PATCH", { ...initial,
      projectUrls: { ...initial.projectUrls, [projects[0]!.id]: "", [projects[1]!.id]: "https://docs.example.test/memrix" }, blackHoleUrl: "" });
    await f.json(`/api/v1/management/projects/${projects[1]!.id}`, "PATCH", { name: "Memrix renamed" });
    assert.deepEqual((await new ReleaseTestingService(f.repository).board()).galaxyLinks, updated);
    assert.deepEqual((await new ReleaseTestingService(f.repository, options).board()).galaxyLinks, updated, "initial values never restore cleared or edited URLs");
    assert.deepEqual((await f.json<WorkflowBoard>("/api/v1/management/board")).galaxyLinks, updated);
    const custom = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "新配置的效能工具", owner: "负责人", business: "productivity" }, "root", 201);
    const latest = (await f.json<WorkflowBoard>("/api/v1/management/board")).galaxyLinks!;
    assert.equal(latest.projectUrls[custom.id], "");
    const configured = await f.json<GalaxyLinks>("/api/v1/management/galaxy-links", "PATCH", { ...latest, projectUrls: { ...latest.projectUrls, [custom.id]: "http://new-tool.test/" } });
    assert.equal(configured.projectUrls[custom.id], "http://new-tool.test/", "new projects are configurable without code changes");
  } finally { await f.close(); }
});

it("requires super-admin configuration rights, rejects unsafe destinations and stale saves atomically", async () => {
  const f = await releaseFlowHttp();
  try {
    const initial = (await f.json<WorkflowBoard>("/api/v1/management/board")).galaxyLinks!;
    const save = (value: unknown, actor = "root", status = 200) => f.json<GalaxyLinks>("/api/v1/management/galaxy-links", "PATCH", value, actor, status);
    await save(initial, "admin", 403); await save(initial, "member", 403);
    for (const url of ["javascript:alert(1)", "data:text/html,test", "/relative", "//host.test", "https://user:secret@example.test/", "https://example.test/\nother", 42, "https://example.test/" + "x".repeat(2048)]) {
      await save({ ...initial, blackHoleUrl: url, supernovaUrl: "https://valid.example.test/" }, "root", 400);
      assert.deepEqual(await f.repository.getGalaxyLinks(), initial);
    }
    await save({ ...initial, projectUrls: { unknown: "http://example.test/" } }, "root", 400);
    await save({ ...initial, unexpected: true }, "root", 400);
    const next = await save({ ...initial, supernovaUrl: " https://changed.example.test/ " });
    assert.equal(next.supernovaUrl, "https://changed.example.test/");
    await save({ ...initial, blackHoleUrl: "https://stale.example.test/" }, "root", 400);
    assert.deepEqual(await f.repository.getGalaxyLinks(), next);
  } finally { await f.close(); }
});
