import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { catalogFixture } from "../helpers/task-catalog-fixture.js";
import { flowActor } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("shows administrators disabled archive actions with floating reasons and hides them from members and owners", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await catalogFixture(15), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  let user = flowActor(), archiveRequests = 0;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/archive")) archiveRequests++; });
  try {
    const empty = await f.read("task-0002");
    empty.linkedTargets = []; empty.targetProgress = {};
    await f.repository.saveCandidate(empty);
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } });
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await mkdir(".artifacts/task-archive", { recursive: true });
    const tooltip = page.getByRole("tooltip").filter({ hasText: "全部平台上线后可归档" });
    for (const layout of ["card", "list"]) {
      if (layout === "list") await page.getByRole("button", { name: "列表视图", exact: true }).click();
      const item = page.locator(`${layout === "card" ? ".task-card" : ".task-list-row"}[data-task-id="task-0001"]`);
      const button = item.locator(".task-archive-button");
      await button.waitFor();
      assert.equal(await button.innerText(), "", "archive action uses an icon without visible text");
      assert.match(await button.getAttribute("title") ?? "", /归档任务|全部平台上线后可归档/);
      assert.equal(await button.getAttribute("aria-disabled"), "true");
      await button.scrollIntoViewIfNeeded();
      const before = await item.boundingBox();
      await button.hover();
      await tooltip.waitFor();
      const after = await item.boundingBox();
      assert.equal(after!.height, before!.height, "the reason does not resize the task");
      assert.equal(after!.width, before!.width);
      assert.equal(await button.evaluate(node => getComputedStyle(node).cursor), "not-allowed");
      await button.click({ force: true });
      await button.focus();
      await page.keyboard.press("Enter"); await page.keyboard.press("Space");
      assert.equal(archiveRequests, 0, "disabled actions never submit an archive request");
      assert.equal(await page.getByRole("dialog").count(), 0);
      await page.screenshot({ path: `.artifacts/task-archive/${layout}-light.png` });
      await page.keyboard.press("Escape");
      await tooltip.waitFor({ state: "hidden" });
      assert(await button.evaluate(node => node === document.activeElement), "Escape preserves keyboard focus");
      await page.locator(`${layout === "card" ? ".task-card" : ".task-list-row"}[data-task-id="task-0002"] .task-archive-button`).focus();
      await page.getByRole("tooltip").filter({ hasText: "先配置适配平台" }).waitFor();
      await page.keyboard.press("Escape");
    }
    await page.getByRole("button", { name: "卡片视图", exact: true }).click();
    await page.locator(".platform-theme > button").click();
    await page.getByRole("button", { name: "深海微光", exact: true }).click();
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const button = page.locator('.task-card[data-task-id="task-0001"] .task-archive-button');
      await button.scrollIntoViewIfNeeded(); await button.focus();
      await tooltip.waitFor();
      const bounds = await tooltip.boundingBox();
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, "tooltip stays inside the viewport");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: `.artifacts/task-archive/card-dark-${width}.png` });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Tab");
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "历史任务" }).click();
    const archive = page.locator('.task-list-row[data-task-id="task-0010"] .task-archive-button');
    await archive.waitFor(); assert.equal(await archive.isEnabled(), true);
    await archive.click();
    await page.getByRole("dialog", { name: "归档任务", exact: true }).getByRole("button", { name: "归档", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-task-id="task-0010"]'));
    assert((await f.read("task-0010")).archivedAt);
    await page.getByRole("button", { name: "已归档" }).click();
    await page.locator('.task-list-row[data-task-id="task-0010"] .task-archive-button').click();
    await page.waitForFunction(() => !document.querySelector('[data-task-id="task-0010"]'));
    assert.equal((await f.read("task-0010")).archivedAt, undefined);
    for (const identity of [flowActor("member"), { ...flowActor("member"), personnelUserId: "owner-user" }, flowActor("admin")]) {
      user = identity;
      await page.reload({ waitUntil: "networkidle" });
      for (const view of ["当前任务", "历史任务", "已归档"]) {
        await page.getByRole("button", { name: view, exact: false }).click();
        for (const layout of ["卡片视图", "列表视图"]) {
          await page.getByRole("button", { name: layout, exact: true }).click();
          await page.locator('.task-catalog-results:not([data-loading="true"]) [data-task-id]').first().waitFor();
          assert.equal(await page.locator(".task-archive-button").count() > 0, identity.roles.includes("admin"), `${identity.personnelUserId ?? identity.roles[0]}: ${view}/${layout}`);
        }
      }
    }
    assert.equal(archiveRequests, 2);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
