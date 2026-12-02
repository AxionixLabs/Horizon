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
    assert.equal(await section.locator(".application-row").count(), projects.length + 2);
    const row = (id: string) => section.locator(`[data-application="${id}"]`);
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
    await row("black-hole").getByRole("button", { name: "编辑 黑洞", exact: true }).click();
    assert.equal(await section.locator(".application-editor .personnel-picker").count(), 0);
    await section.getByRole("textbox", { name: "访问地址", exact: true }).fill("https://example.test/black-hole"); await save();
    await row("supernova").getByRole("button", { name: "编辑 超新星", exact: true }).click();
    assert.equal(await section.locator(".application-editor .personnel-picker").count(), 0);
    await section.getByRole("textbox", { name: "访问地址", exact: true }).fill("https://example.test/supernova"); await save();
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await row(a.id).locator(".application-owner").textContent(), "负责人");
    assert.equal(await row("supernova").locator(".application-url").textContent(), "https://example.test/supernova");
    await mkdir(".artifacts/application-settings", { recursive: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await section.scrollIntoViewIfNeeded();
      await row(a.id).getByRole("button", { name: `编辑 ${a.name}`, exact: true }).click();
      assert.equal(await section.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await section.screenshot({ path: `.artifacts/application-settings/settings-${width}.png` });
      await section.getByRole("button", { name: "取消", exact: true }).click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('.platform-sidebar a[href="#tasks"]').click();
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    const planet = page.locator(`[data-node="project:${a.id}"]`), card = page.locator(".galaxy-application-card");
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await planet.focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-application-card")?.textContent?.includes("Windows"));
    assert.match(await card.textContent() ?? "", /Framix.*负责人.*Windows/);
    assert.doesNotMatch(await card.textContent() ?? "", /产品经理|模块维护|业务模块|近期成果/);
    assert.equal(await card.locator(".galaxy-application-heading").evaluate(node => {
      const title = node.querySelector("strong")!.getBoundingClientRect(), dot = node.querySelector("span")!.getBoundingClientRect();
      return Math.abs(title.y + title.height / 2 - dot.y - dot.height / 2) < 1;
    }), true);
    await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/application-settings/hover-desktop.png" });
    const originalPlanet = await planet.elementHandle();
    await f.update("application-latest", { title: "完成 Windows 回归与更新检查" });
    await page.waitForFunction(() => document.querySelector(".galaxy-application-task")?.textContent === "完成 Windows 回归与更新检查", undefined, { timeout: 20000 });
    assert.equal(await originalPlanet!.evaluate(element => element.isConnected), true, "task refresh retains the existing planet");
    const open = async (selector: string, url: string) => {
      const popup = context.waitForEvent("page"), link = page.locator(selector);
      await link.focus(); await link.press("Enter"); const target = await popup; await target.waitForLoadState();
      assert.equal(target.url(), url); assert.equal(await target.evaluate(() => window.opener), null); await target.close();
      assert.equal(new URL(page.url()).hash, "#tasks");
    };
    await open(`[data-node="project:${a.id}"]`, "http://192.168.2.85/framix");
    await open(".galaxy-black-hole", "https://example.test/black-hole");
    const empty = page.locator(`[data-node="project:${projects[3]!.id}"]`);
    await empty.focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-application-card strong")?.textContent === "未配置工具");
    assert.equal(await empty.getAttribute("aria-disabled"), "true");
    const pagesBefore = context.pages().length; await empty.press("Enter"); assert.equal(context.pages().length, pagesBefore);
    assert.equal(await card.locator(".galaxy-application-task").isVisible(), false);
    await page.setViewportSize({ width: 390, height: 1000 });
    await planet.focus();
    await page.waitForFunction(() => document.querySelector(".galaxy-application-card strong")?.textContent === "Framix");
    await page.waitForFunction(() => {
      const element = document.querySelector(".galaxy-application-card")!;
      const a = element.getBoundingClientRect(), b = element.closest(".galaxy-space")!.getBoundingClientRect();
      return a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
    });
    await page.locator(".galaxy-scene").screenshot({ path: ".artifacts/application-settings/hover-mobile.png" });
    actor = "admin";
    await page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await section.count(), 0, "accounts without settings:read cannot open configuration");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
