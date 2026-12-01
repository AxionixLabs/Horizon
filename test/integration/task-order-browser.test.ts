import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { ReleaseCandidate } from "../../src/release-testing/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("moves the first card across projects and keeps click sorting usable after dragging and reloading", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const a = await f.create([], "排序任务 A");
    const project = await f.json<{ id: string }>("/api/v1/management/projects", "POST", { name: "独立项目", owner: "负责人" }, "root", 201);
    const b = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: project.id, title: "排序任务 B" }, "root", 201);
    const c = await f.create([], "排序任务 C");
    // Existing projects may have identical ranks. The visible order is authoritative.
    for (const [index, task] of [a, b, c].entries()) await f.repository.saveCandidate({ ...task, sortOrder: 0, createdAt: `2026-01-01T00:00:0${index}.000Z` });
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const card = (id: string) => page.locator(`[data-task-id="${id}"]`);
    const ordered = async (ids: string[], all = ids) => {
      await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll("[data-task-id]")].map(node => node.getAttribute("data-task-id"))) === JSON.stringify(expected), ids);
      await page.waitForFunction(() => document.querySelector("#execution")?.getAttribute("aria-busy") === "false");
      assert.deepEqual((await f.repository.listCandidates()).map(task => task.id), all);
    };
    const menuMove = async (id: string, label: string) => {
      await card(id).locator(".task-sort-handle").click();
      await card(id).getByRole("button", { name: label, exact: true }).click();
    };
    await ordered([a.id, b.id, c.id]);
    await card(a.id).locator(".task-sort-handle").dragTo(card(b.id));
    await ordered([b.id, a.id, c.id]);
    await menuMove(a.id, "移到末位"); await ordered([b.id, c.id, a.id]);
    await menuMove(a.id, "移到首位"); await ordered([a.id, b.id, c.id]);
    await menuMove(a.id, "下移"); await ordered([b.id, a.id, c.id]);
    await card(a.id).locator(".task-sort-handle").press("Alt+ArrowUp"); await ordered([a.id, b.id, c.id]);
    await card(a.id).locator(".task-sort-handle").dragTo(card(c.id)); await ordered([b.id, c.id, a.id]);
    await page.reload({ waitUntil: "networkidle" }); await ordered([b.id, c.id, a.id]);
    await menuMove(a.id, "移到首位"); await ordered([a.id, b.id, c.id]);
    await page.getByRole("button", { name: "列表视图", exact: true }).click();
    await page.locator(".task-list-row").first().waitFor();
    await card(a.id).locator(".task-sort-handle").dragTo(card(c.id)); await ordered([b.id, c.id, a.id]);
    await page.locator(".project-switcher-trigger").click();
    await page.locator('[data-project-drag="Neewer Home"]').click();
    await ordered([c.id, a.id], [b.id, c.id, a.id]);
    await menuMove(a.id, "移到首位"); await ordered([a.id, c.id], [b.id, a.id, c.id]);
    await menuMove(a.id, "移到末位"); await ordered([c.id, a.id], [b.id, c.id, a.id]);
    assert.equal((await f.read(a.id)).projectId, f.project.id);
    assert.equal((await f.read(b.id)).projectId, project.id);
    assert.deepEqual(errors, []);
  } finally { await page.close(); await browser.close(); await f.close(); }
});

it("moves tasks to the first and last positions beyond the visible page", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  try {
    const template = await f.create([], "分页任务");
    for (let index = 1; index <= 28; index++) await f.repository.saveCandidate({ ...template, id: `paged-${index}`, title: `分页任务 ${index}`, sortOrder: index * 1024 });
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const move = async (id: string, label: string) => {
      const task = page.locator(`[data-task-id="${id}"]`);
      await task.locator(".task-sort-handle").click();
      const response = page.waitForResponse(value => value.url().includes("/api/v1/management/board"));
      await task.getByRole("button", { name: label, exact: true }).click();
      await response;
      await page.waitForFunction(() => document.querySelector("#execution")?.getAttribute("aria-busy") === "false");
    };
    await move(template.id, "移到末位");
    assert.equal((await f.repository.taskOrder()).at(-1)?.id, template.id);
    await page.getByRole("button", { name: "下一页任务" }).click();
    await page.locator(`[data-task-id="${template.id}"]`).waitFor();
    await move(template.id, "移到首位");
    assert.equal((await f.repository.taskOrder())[0]?.id, template.id);
    await page.getByRole("button", { name: "上一页任务" }).click();
    await page.waitForFunction(id => document.querySelector("[data-task-id]")?.getAttribute("data-task-id") === id, template.id);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator("[data-task-id]").first().getAttribute("data-task-id"), template.id);
  } finally { await page.close(); await browser.close(); await f.close(); }
});
