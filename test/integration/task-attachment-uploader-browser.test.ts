import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { attachmentTypes } from "../../frontend/features/testing/task-detail-attachments.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

test("uploaded names remain right aligned and vertically centered without repeating metadata or widening attachment rows", { skip: !executablePath }, async () => {
  const actor = { ...flowActor(), displayName: "周宁" };
  const f = await releaseFlowHttp([], { root: actor });
  const task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  try {
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") return route.fulfill({ json: { user: actor, permissions: actor.permissions, groups: [] } });
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management?task=${task.id}#tasks`);
    await page.locator("#evidence-modal").waitFor();
    for (const config of Object.values(attachmentTypes)) {
      await page.locator(`#detail-${config.view}-tab`).click();
      await page.locator(`#${config.inputId}`).setInputFiles({ name: `${config.category}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("proof") });
      await page.locator(`#${config.buttonId}`).click();
      await page.locator(`#detail-${config.listId} .detail-file-uploader`).waitFor();
      assert.equal(await page.locator(`#detail-${config.listId} .detail-file-uploader`).innerText(), "周宁");
    }
    const longName = "一位姓名很长的附件上传人员";
    actor.displayName = longName;
    await page.locator("#test-plan-attachment").setInputFiles({ name: "long-name.pdf", mimeType: "application/pdf", buffer: Buffer.from("proof") });
    await page.locator("#upload-test-plan").click();
    await page.getByLabel(`上传人：${longName}`, { exact: true }).waitFor();
    actor.displayName = "更改后的账号姓名";
    await page.reload();
    await page.locator("[data-task-open]").first().click();
    await page.locator("#evidence-modal").waitFor();
    await mkdir(".artifacts/attachment-uploader", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const config of Object.values(attachmentTypes)) {
        await page.locator(`#detail-${config.view}-tab`).click();
        const row = page.locator(`#detail-${config.listId} .detail-file`).first();
        const expectedName = config.category === "testing" ? longName : "周宁";
        assert.equal(await row.locator(".detail-file-uploader").innerText(), expectedName);
        assert.equal(await row.locator("small").count(), 1);
        assert.match(await row.locator("small").innerText(), /^1 KB · /);
        assert.equal((await row.innerText()).includes("上传人："), false);
        const measure = () => row.evaluate(element => {
          const name = element.querySelector(".detail-file-uploader")!;
          const info = element.querySelector("div")!;
          const a = name.getBoundingClientRect(), b = info.getBoundingClientRect(), r = element.getBoundingClientRect();
          return { centerDifference: Math.abs(a.y + a.height / 2 - b.y - b.height / 2), rightGap: r.right - a.right,
            gap: a.left - b.right, fits: element.scrollWidth <= element.clientWidth, height: r.height, title: name.getAttribute("title"), clipped: name.scrollWidth > name.clientWidth };
        });
        const normal = await measure();
        assert.ok(normal.centerDifference < 1 && normal.rightGap < 1 && normal.gap >= 11 && normal.fits, JSON.stringify({ width, normal }));
        assert.equal(normal.title, expectedName);
        if (config.category === "testing") {
          assert.ok(normal.clipped);
          assert.equal(normal.height, (await page.locator(`#detail-${config.listId} .detail-file`).last().boundingBox())!.height);
        }
        await row.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `.artifacts/attachment-uploader/${config.category}-${width}.png` });
      }
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});
