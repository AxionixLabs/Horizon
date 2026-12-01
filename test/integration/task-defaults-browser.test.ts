import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { DeliveryProject } from "../../src/release-testing/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("configures business defaults in stable rows and carries them into editable new tasks", { skip: !executablePath, timeout: 90_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(7000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const timestamp = new Date().toISOString();
    const people = ["林泽", "陈晨", "蒋芊", "丁伟柳", "肖强", "程思远", "许知遥", "跨平台质量保障负责人"].map((name, index) => ({ id: `person-${index}`, userId: `dd-${index}`, name, department: "智能信息化部", enabled: true, createdAt: timestamp, updatedAt: timestamp }));
    await f.repository.savePersonnel(people);
    const web = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "Web 项目", owner: "负责人", business: "web" }, "root", 201);
    const tools = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "效能项目", owner: "负责人", business: "productivity" }, "root", 201);
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === "/api/v1/auth/users") return route.fulfill({ json: [] });
      if (path === "/api/v1/auth/groups") return route.fulfill({ json: { groups: [], users: [], permissions: [] } });
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#settings`, { waitUntil: "networkidle" });
    assert.deepEqual(errors, []);
    await page.locator("#settings-task-defaults > summary").click();
    const section = page.locator("#settings-task-defaults");
    const choose = async (id: string, ids: string[]) => {
      await page.locator(`#${id}-select .custom-select-trigger`).click();
      const clear = page.locator(`#${id}-select [data-personnel-clear]`);
      if (await clear.isEnabled()) await clear.click();
      for (const value of ids) await page.locator(`#${id}-options [data-value="${value}"]`).click();
      await page.locator(`#${id}-select [data-personnel-done]`).click();
    };
    const save = async (business: string, label: string) => {
      const response = page.waitForResponse(value => value.url().endsWith(`/task-defaults/${business}`));
      await page.getByRole("button", { name: `保存 ${label} 默认相关人`, exact: true }).click();
      assert.equal((await response).status(), 200);
      await page.waitForFunction(id => document.querySelector(`.task-defaults-row[data-business="${id}"]`)?.getAttribute("aria-busy") === "false", business);
    };
    const bounds = () => section.locator(".task-defaults-row, .select-tag-control, .task-defaults-save").evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height };
    }));
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await section.scrollIntoViewIfNeeded();
      const before = await bounds();
      await choose("task-defaults-app", people.map(person => person.id));
      assert.deepEqual(await bounds(), before, `${width}: multiple selected people must not change row or button geometry`);
      assert(await section.evaluate(node => node.scrollWidth <= node.clientWidth));
      await choose("task-defaults-app", []);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await choose("task-defaults-app", ["person-0", "person-1"]); await save("app", "App");
    await choose("task-defaults-web", ["person-2"]); await save("web", "Web");
    await choose("task-defaults-productivity", ["person-3", "person-4"]);
    await page.route("**/api/v1/management/task-defaults/productivity", route => route.fulfill({ status: 503, json: { error: "保存暂不可用" } }), { times: 1 });
    await page.getByRole("button", { name: "保存 效能平台 默认相关人", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#notice")?.textContent?.includes("保存暂不可用"));
    assert.deepEqual(JSON.parse(await page.locator("#task-defaults-productivity").inputValue()), ["person-3", "person-4"]);
    await save("productivity", "效能平台");
    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(JSON.parse(await page.locator("#task-defaults-app").inputValue()), ["person-0", "person-1"]);
    await mkdir(".artifacts/task-defaults", { recursive: true });
    await page.screenshot({ path: ".artifacts/task-defaults/settings-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 1000 });
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: ".artifacts/task-defaults/settings-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => { localStorage.setItem("relayhub.theme", "ocean"); });
    await page.reload({ waitUntil: "networkidle" });
    await page.screenshot({ path: ".artifacts/task-defaults/settings-dark.png", fullPage: true });
    await page.locator("#new-candidate").click();
    await page.locator("#modal").waitFor();
    const project = async (id: string) => {
      await page.locator("#project-id-select .custom-select-trigger").click();
      await page.locator(`#project-id-options [data-value="${id}"]`).click();
    };
    const related = async () => JSON.parse(await page.locator("#candidate-developers").inputValue());
    await project(f.project.id); assert.deepEqual(await related(), ["person-0", "person-1"]);
    await page.locator("#candidate-developers-select .custom-select-trigger").click();
    await page.locator('#candidate-developers-options [data-value="person-7"]').click();
    await page.locator("#candidate-developers-select [data-personnel-done]").click();
    await project(web.id); assert.deepEqual(await related(), ["person-2", "person-7"]);
    await project(tools.id); assert.deepEqual(await related(), ["person-3", "person-4", "person-7"]);
    await page.screenshot({ path: ".artifacts/task-defaults/new-task.png" });
    await choose("candidate-developers", []);
    await page.locator("#candidate-title").fill("人工清空默认相关人");
    await page.locator('#candidate-form button[type="submit"]').click();
    await page.locator("#modal").waitFor({ state: "hidden" });
    const task = (await f.repository.listCandidates()).find(item => item.title === "人工清空默认相关人")!;
    assert.deepEqual(task.assignees?.relatedIds, []); assert.equal(task.projectId, tools.id);
    assert.deepEqual(errors, []);
  } finally { await page.close(); await browser.close(); await f.close(); }
});
