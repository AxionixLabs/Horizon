import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { DeliveryProject, WorkflowBoard } from "../../src/release-testing/types.js";
import type { GalaxyLinks } from "../../src/release-testing/galaxy-links.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
it("opens productivity pages without filtering tasks and edits persistent destinations on desktop and mobile", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    await f.create(undefined, "保持当前任务列表");
    const projects: DeliveryProject[] = [];
    for (const name of ["Framix", "Memrix", "DeviceMesh", "RelayHub", "DeskFlow", "New Tool"]) projects.push(await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name, owner: "负责人", business: "productivity" }, "root", 201));
    const initial = (await f.json<WorkflowBoard>("/api/v1/management/board")).galaxyLinks!;
    const urls = ["https://github.com/PlaxtonFlarion/SoftwareCenter/blob/main/Assets/Framix/README.md", "https://github.com/PlaxtonFlarion/SoftwareCenter/blob/main/Assets/Memrix/README.md",
      "http://192.168.2.85/", "http://192.168.2.100:8000/toolbox/RelayHub", "http://192.168.2.100:8000/toolbox/deskflow", ""];
    await f.json<GalaxyLinks>("/api/v1/management/galaxy-links", "PATCH", { ...initial, projectUrls: Object.fromEntries(projects.map((project, index) => [project.id, urls[index]])) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", hasTouch: true });
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== f.base) return route.fulfill({ contentType: "text/html", body: "<h1>Destination</h1>" });
      if (url.pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    const page = await context.newPage(), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(10000);
    await page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    const board = await f.json<WorkflowBoard>("/api/v1/management/board");
    const open = async (selector: string, url: string, touch = false) => {
      const popup = context.waitForEvent("page"), link = page.locator(selector);
      if (touch) await link.tap(); else { await link.focus(); await link.press("Enter"); }
      const target = await popup; await target.waitForLoadState();
      assert.equal(target.url(), url); assert.equal(await target.evaluate(() => window.opener), null);
      await target.close();
      assert.equal(await page.locator(".task-card").count(), 1);
      assert.equal(new URL(page.url()).hash, "#tasks");
    };
    for (const project of projects.slice(0, 5)) await open(`[data-node="project:${project.id}"]`, board.galaxyLinks!.projectUrls[project.id]!);
    const device = page.locator(`[data-node="project:${projects[2]!.id}"]`), position = await device.boundingBox();
    assert(position);
    const pagesBeforeDrag = context.pages().length;
    await page.mouse.move(position.x + position.width / 2, position.y + position.height / 2); await page.mouse.down();
    await page.mouse.move(position.x + position.width / 2 + 70, position.y + position.height / 2 + 30, { steps: 8 }); await page.mouse.up();
    assert.equal(context.pages().length, pagesBeforeDrag, "rotating the productivity system must not open an external page");
    assert.equal(await page.locator(`[data-node="project:${projects[5]!.id}"]`).isDisabled(), true);
    await open(".galaxy-black-hole", "https://api.appserverx.com/");
    await page.locator(".galaxy-black-hole").hover();
    assert.doesNotMatch(await page.locator(".galaxy-black-hole").getAttribute("aria-label") ?? "", /队列|任务/);
    await page.locator('.platform-sidebar a[href="#settings"]').click();
    const section = page.locator("#settings-galaxy-links"); await section.locator("summary").click();
    const select = async (name: string) => {
      await section.locator("#galaxy-link-project-select .custom-select-trigger").click();
      await section.getByRole("option", { name, exact: true }).click();
    };
    await section.locator("#galaxy-link-project-select .custom-select-trigger").click();
    assert.deepEqual(await section.getByRole("option").allTextContents(), projects.map(project => project.name));
    await page.keyboard.press("Escape");
    const custom = "http://192.168.2.85/custom-device-page";
    await select("DeviceMesh"); await section.getByRole("textbox", { name: "项目跳转地址", exact: true }).fill(custom);
    await select("Framix"); await section.getByRole("textbox", { name: "项目跳转地址", exact: true }).fill("");
    await section.getByRole("textbox", { name: "超新星跳转地址", exact: true }).fill("https://example.test/nova");
    const response = page.waitForResponse(value => value.url().endsWith("/galaxy-links") && value.request().method() === "PATCH");
    await section.getByRole("button", { name: "保存跳转地址", exact: true }).click(); assert.equal((await response).status(), 200);
    await page.locator('.platform-sidebar a[href="#tasks"]').click();
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await open(`[data-node="project:${projects[2]!.id}"]`, custom);
    assert.equal(await page.locator(`[data-node="project:${projects[0]!.id}"]`).isDisabled(), true);
    await page.locator('.platform-sidebar a[href="#settings"]').click();
    await page.reload({ waitUntil: "networkidle" });
    await select("Framix"); assert.equal(await section.getByRole("textbox", { name: "项目跳转地址", exact: true }).inputValue(), "");
    await select("DeviceMesh"); assert.equal(await section.getByRole("textbox", { name: "项目跳转地址", exact: true }).inputValue(), custom);
    const added = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "动态新增工具", owner: "负责人", business: "productivity" }, "root", 201);
    await page.locator("#refresh").click();
    await section.locator("#galaxy-link-project-select .custom-select-trigger").click();
    await section.getByRole("option", { name: added.name, exact: true }).click();
    assert.equal(await section.getByRole("textbox", { name: "项目跳转地址", exact: true }).inputValue(), "");
    await select("DeviceMesh");
    await mkdir(".artifacts/galaxy-links", { recursive: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await section.scrollIntoViewIfNeeded();
      assert.equal(await section.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await section.screenshot({ path: `.artifacts/galaxy-links/settings-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('.platform-sidebar a[href="#tasks"]').click();
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await open(`[data-node="project:${projects[2]!.id}"]`, custom);
    assert.equal(await page.locator(`[data-node="project:${projects[0]!.id}"]`).isDisabled(), true);
    await page.setViewportSize({ width: 390, height: 1000 });
    await open(".galaxy-black-hole", "https://api.appserverx.com/", true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
