import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { DeliveryProject, WorkflowBoard } from "../../src/release-testing/types.js";
import type { ApplicationSettings } from "../../src/release-testing/application-settings.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
it("edits application owners/links, shows live task previews and retains scene/navigation layout", { skip: !executablePath, timeout: 90000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const template = await f.create(undefined, "保持当前任务列表");
    const projects: DeliveryProject[] = [];
    for (const name of ["Framix", "DeviceMesh", "RelayHub", "未配置工具"]) projects.push(await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name, owner: "负责人", business: "productivity" }, "root", 201));
    const a = projects[0]!, b = projects[1]!;
    await f.repository.saveCandidate({ ...template, id: "application-latest", projectId: a.id, title: "完成 Windows 首版调试与发布流程联调", updatedAt: "2026-12-02T12:00:00.000Z" });
    await f.repository.saveCandidate({ ...template, id: "application-other", projectId: b.id, title: "核对资产归属", updatedAt: "2026-12-02T12:00:00.000Z" });
    let settings = (await f.json<WorkflowBoard>("/api/v1/management/board")).applicationSettings!;
    for (const project of projects.slice(0, 3)) settings = await f.json<ApplicationSettings>("/api/v1/management/application-settings", "PATCH", {
      kind: "project", revision: settings.revision, projectId: project.id, ownerId: "", url: `https://example.test/${project.name}`,
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", hasTouch: true });
    let actor = "root";
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== f.base) return route.fulfill({ contentType: "text/html", body: "<h1>Destination</h1>" });
      if (url.pathname === "/api/v1/auth/me") { const user = flowActor(actor); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const page = await context.newPage(), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(10000);
    await page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    const section = page.locator("#settings-applications"); await section.locator("summary").click();
    assert.equal(await section.getByText("应用配置", { exact: true }).count(), 1);
    assert.equal(await section.locator(".application-row").count(), projects.length + 4);
    const sidebarOrder = await page.locator(".platform-sidebar nav a").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")?.slice(1)).filter(id => id === "assets" || id === "plants"));
    assert.deepEqual(await section.locator('[data-application^="module-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-application")?.slice(7))), sidebarOrder, "built-in applications follow the sidebar order");
    const row = (id: string) => section.locator(`[data-application="${id}"]`);
    for (const id of ["black-hole", "supernova"]) assert.equal(await row(id).locator(".application-name svg").isVisible(), true);
    await row(a.id).getByRole("button", { name: `编辑 ${a.name}`, exact: true }).click();
    const form = section.getByRole("form", { name: `编辑 ${a.name}` });
    await form.locator(".custom-select-trigger").click();
    await page.getByRole("searchbox", { name: "搜索负责人" }).fill("fuzeren");
    await page.getByRole("option", { name: "负责人", exact: false }).click();
    await form.getByRole("textbox", { name: "访问地址", exact: true }).fill("http://192.168.2.85/framix");
    assert.equal(await form.getByRole("textbox").count(), 1, "no editable description or task-content field");
    const save = async () => {
      const response = page.waitForResponse(value => value.url().endsWith("/application-settings") && value.request().method() === "PATCH");
      await section.getByRole("button", { name: "保存", exact: true }).click(); assert.equal((await response).status(), 200);
      await section.locator(".application-editor").waitFor({ state: "detached" });
    };
    await save();
    assert.equal(await row(a.id).locator(".application-owner").textContent(), "负责人");
    for (const [id, name, project] of [["plants", "植间来信", a], ["assets", "资产管理", b]] as const) {
      await row(`module-${id}`).getByRole("button", { name: `编辑 ${name}`, exact: true }).click();
      const editor = section.getByRole("form", { name: `编辑 ${name}` });
      await editor.locator(`[id="application-owner-module-${id}-select"] .custom-select-trigger`).click();
      await page.getByRole("option", { name: "负责人", exact: false }).click();
      await editor.locator(`[id="application-project-module-${id}-select"] .custom-select-trigger`).click();
      await page.getByRole("option", { name: project.name, exact: true }).click();
      assert.equal(await editor.getByRole("textbox", { name: "访问地址" }).count(), 0, "internal navigation cannot be overridden");
      await save();
      assert.equal(await row(`module-${id}`).locator(".application-owner").textContent(), "负责人");
    }
    await row("black-hole").getByRole("button", { name: "编辑 黑洞", exact: true }).click();
    assert.equal(await section.locator(".application-editor .personnel-picker").count(), 0);
    assert.equal(await section.getByRole("textbox", { name: "显示名称", exact: true }).inputValue(), "AppServerX");
    await section.getByRole("textbox", { name: "显示名称", exact: true }).fill("   ");
    assert.equal(await section.getByRole("button", { name: "保存", exact: true }).isDisabled(), true);
    await section.getByRole("textbox", { name: "显示名称", exact: true }).fill("引力网关");
    await section.getByRole("textbox", { name: "访问地址", exact: true }).fill("https://example.test/black-hole"); await save();
    await row("supernova").getByRole("button", { name: "编辑 超新星", exact: true }).click();
    assert.equal(await section.locator(".application-editor .personnel-picker").count(), 0);
    assert.equal(await section.getByRole("textbox", { name: "显示名称", exact: true }).inputValue(), "ProxyMind");
    await section.getByRole("textbox", { name: "显示名称", exact: true }).fill("星云工具");
    await section.getByRole("textbox", { name: "访问地址", exact: true }).fill("https://example.test/supernova"); await save();
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await row(a.id).locator(".application-owner").textContent(), "负责人");
    assert.equal(await row("supernova").locator(".application-url").textContent(), "https://example.test/supernova");
    assert.equal(await row("black-hole").locator(".application-display-name").textContent(), "引力网关");
    assert.equal(await row("supernova").locator(".application-display-name").textContent(), "星云工具");
    await mkdir(".artifacts/application-settings", { recursive: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await section.scrollIntoViewIfNeeded();
      await row("black-hole").getByRole("button", { name: "编辑 黑洞", exact: true }).click();
      assert.equal(await section.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await section.screenshot({ path: `.artifacts/application-settings/settings-${width}.png` });
      await section.getByRole("button", { name: "取消", exact: true }).click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('.platform-sidebar a[href="#tasks"]').click();
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await page.locator('.task-header-reveal[data-ready="true"]').waitFor();
    const planet = page.locator(`[data-node="project:${a.id}"]`), label = page.locator(".galaxy-annotation-label");
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await planet.focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-annotation-label")?.textContent?.includes("Windows"));
    assert.match(await label.textContent() ?? "", /Framix · 负责人.*Windows/);
    assert.doesNotMatch(await label.textContent() ?? "", /产品经理|模块维护|业务模块|近期成果/);
    assert.equal(await label.evaluate(node => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
    await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/application-settings/hover-desktop.png" });
    const originalPlanet = await planet.elementHandle();
    await f.update("application-latest", { title: "完成 Windows 回归与更新检查" });
    await page.waitForFunction(() => document.querySelector(".galaxy-annotation-detail")?.textContent === "完成 Windows 回归与更新检查", undefined, { timeout: 20000 });
    assert.equal(await originalPlanet!.evaluate(element => element.isConnected), true, "task refresh retains the existing planet");
    for (const [id, name, title] of [["plants", "植间来信", "完成 Windows 回归与更新检查"], ["assets", "资产管理", "核对资产归属"]] as const) {
      const module = page.locator(`[data-node="module:${id}"]`);
      await module.focus();
      await page.waitForFunction(name => document.querySelector(".galaxy-annotation-title")?.textContent === `${name} · 负责人`, name);
      assert.match(await label.textContent() ?? "", new RegExp(`${name}.*负责人.*${title}`));
      assert.equal(await module.getAttribute("aria-haspopup"), "dialog");
      await page.locator(".galaxy-scene").screenshot({ path: `.artifacts/application-settings/hover-${id}.png` });
    }
    const open = async (selector: string, url: string) => {
      const popup = context.waitForEvent("page"), link = page.locator(selector);
      await link.focus(); await link.press("Enter"); const target = await popup; await target.waitForLoadState();
      assert.equal(target.url(), url); assert.equal(await target.evaluate(() => window.opener), null); await target.close();
      assert.equal(new URL(page.url()).hash, "#tasks");
    };
    await open(`[data-node="project:${a.id}"]`, "http://192.168.2.85/framix");
    await page.locator(".galaxy-black-hole").focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-annotation-title")?.textContent === "引力网关");
    assert.equal(await page.locator(".galaxy-black-hole").getAttribute("aria-label"), "引力网关，在新标签页打开");
    await open(".galaxy-black-hole", "https://example.test/black-hole");
    const empty = page.locator(`[data-node="project:${projects[3]!.id}"]`);
    await empty.focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-annotation-title")?.textContent === "未配置工具");
    assert.equal(await empty.getAttribute("aria-disabled"), "true");
    const pagesBefore = context.pages().length; await empty.press("Enter"); assert.equal(context.pages().length, pagesBefore);
    assert.equal(await label.locator(".galaxy-annotation-detail").isVisible(), false);
    await page.setViewportSize({ width: 390, height: 1000 });
    await planet.focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-annotation-title")?.textContent === "Framix · 负责人");
    await page.waitForFunction(() => {
      const element = document.querySelector(".galaxy-annotation-label")!;
      const a = element.getBoundingClientRect(), b = element.closest(".galaxy-space")!.getBoundingClientRect();
      return a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
    });
    await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/application-settings/hover-mobile.png" });
    actor = "admin";
    await page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await section.count(), 0, "accounts without settings:read cannot open configuration");
    await page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await page.locator('.task-header-reveal[data-ready="true"]').waitFor();
    await page.locator('[data-node="module:plants"]').press("Enter");
    await page.getByRole("heading", { name: "未授权", exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, "#tasks");
    await page.getByRole("button", { name: "返回星图", exact: false }).click();
    await page.locator('[data-node="module:assets"]').press("Enter");
    await page.waitForURL(url => url.hash === "#assets");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
