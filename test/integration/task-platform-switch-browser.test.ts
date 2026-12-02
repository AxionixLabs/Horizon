import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

test("inline platform selection defaults to the first platform, protects drafts and uploads, and stays selected after writes", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let failSave = false;
  let failUploadName = "";
  let releaseSave: (() => void) | undefined;
  let saveGate: Promise<void> | undefined;
  const taskPath = `/api/v1/management/tasks/${task.id}`;
  try {
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (path === taskPath && route.request().method() === "PATCH") {
        if (failSave) return route.fulfill({ status: 503, json: { error: "本次保存失败" } });
        if (saveGate) await saveGate;
      }
      if (path === `${taskPath}/attachment` && failUploadName && route.request().postDataBuffer()?.includes(Buffer.from(`filename="${failUploadName}"`))) {
        return route.fulfill({ status: 503, json: { error: "附件暂时上传失败" } });
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const open = async () => { await page.locator("[data-task-open]").first().click(); await page.locator("#evidence-modal").waitFor(); };
    const select = (id: string) => page.locator(`[data-detail-platform="home-${id}"]`);
    const selected = () => page.locator("[data-detail-platform][aria-pressed=true]").getAttribute("data-detail-platform");
    const save = async () => {
      const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith(taskPath) && r.request().method() === "PATCH"), page.locator("#save-state").click()]);
      assert.equal(response.status(), 200);
      await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.endsWith("任务状态已保存"));
      return response.request().postDataJSON();
    };
    await page.locator('[data-platform-focus="home-ios"]').first().click();
    await page.locator("#evidence-modal").waitFor();
    assert.equal(await selected(), "home-ios", "opening from a platform entry focuses that platform");
    await page.locator("#close-evidence").click();
    await open();
    assert.equal(await selected(), "home-android");
    assert.equal(await page.locator("#detail-execution .detail-platform-field").count(), 0, "platform adjustment is outside the summary page");
    assert.equal(await page.locator("#detail-settings-tab").count(), 0);
    assert.equal(await page.getByRole("heading", { name: "平台执行", exact: true }).count(), 0);
    assert.equal(await page.locator("#advance-stage").isEnabled(), true);
    assert.equal(await page.locator("#save-state").isDisabled(), true, "default selection must not create an unsaved change");
    const selectedBackground = await select("android").evaluate(element => getComputedStyle(element).backgroundColor);
    const unselectedBackground = await select("ios").evaluate(element => getComputedStyle(element).backgroundColor);
    assert.notEqual(selectedBackground, unselectedBackground, "the selected platform remains visually emphasized");
    assert.equal(unselectedBackground, "rgba(0, 0, 0, 0)", "unselected platforms do not carry a background fill");
    await select("ios").click();
    await page.locator("#close-evidence").click(); await open();
    assert.equal(await selected(), "home-android", "reopening starts at the first configured platform");
    assert.equal(await page.getByRole("tab").count(), 5);
    await mkdir(".artifacts/platform-inline", { recursive: true });
    await page.screenshot({ path: ".artifacts/platform-inline/default-selection.png" });
    await select("android").click();
    for (const width of [1440, 768, 620, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator("#detail-execute-tab").click();
      const frame = () => page.locator(".detail-header, .detail-tabs, .detail-footer, #save-state").evaluateAll(nodes => nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
      }));
      const before = await frame();
      for (const id of ["android", "ios", "server"]) {
        await select(id).click();
        assert.equal(await selected(), `home-${id}`);
        assert.deepEqual(await frame(), before, `${width}: selecting ${id} keeps the frame stable`);
        const peopleGap = await page.locator("#detail-execution").evaluate(panel => {
          const progress = panel.querySelector(".detail-execution-slot")!.getBoundingClientRect();
          const people = panel.querySelector('[aria-label="任务全局信息"]')!.getBoundingClientRect();
          return people.top - progress.bottom;
        });
        assert.equal(peopleGap, 16, `${width}: ${id} keeps the normal gap between platform progress and global people`);
        const columns = await page.locator(".detail-summary-fields").evaluate(panel =>
          [".detail-progress-section .detail-fields > *", ".detail-people > *", '[aria-label="任务优先级与完成时间"] > *'].map(selector => [...panel.querySelectorAll(selector)].map(node => {
            const { x, width } = node.getBoundingClientRect(); return { x, width };
          })));
        assert.deepEqual(columns[0], columns[1], `${width}: progress and people share the same column edges`);
        assert.deepEqual(columns[2], columns[1], `${width}: priority and dates align with the personnel columns`);
        assert.equal(await page.locator("#advance-stage .platform-icon").getAttribute("src"), await select(id).locator(".platform-icon").getAttribute("src"));
        assert.equal(await page.locator("#advance-stage").innerText(), "推进至待测试");
        assert.equal(await page.locator(".detail-footer").evaluate(el => el.scrollWidth <= el.clientWidth), true, `${width}: footer fits`);
      }
      for (const view of ["requirement", "files", "plan", "records", "execute"]) {
        await page.locator(`#detail-${view}-tab`).click();
        assert.deepEqual(await frame(), before, `${width}: switching to ${view} keeps the frame stable`);
      }
      await page.screenshot({ path: `.artifacts/platform-inline/selected-${width}.png` });
      if (width === 1440 || width === 390) {
        await page.evaluate(() => { document.documentElement.dataset.theme = "ocean"; });
        await page.screenshot({ path: `.artifacts/platform-inline/platform-tones-dark-${width}.png` });
        await page.evaluate(() => { document.documentElement.dataset.theme = "blueprint"; });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await select("android").click(); await page.locator("#detail-plan-tab").click();
    await page.locator("#testing-content").fill("Android 专属测试方案");
    await select("ios").click();
    assert.equal(await selected(), "home-android");
    assert.match(await page.locator("#detail-feedback").innerText(), /请先保存/);
    assert.equal(await page.locator("#testing-content").inputValue(), "Android 专属测试方案");
    failSave = true;
    await page.locator("#save-state").click();
    await page.getByRole("status").filter({ hasText: "本次保存失败" }).waitFor();
    assert.equal(await selected(), "home-android");
    failSave = false;
    saveGate = new Promise(resolve => { releaseSave = resolve; });
    const pendingSave = save();
    await page.waitForRequest(r => r.url().endsWith(taskPath) && r.method() === "PATCH");
    assert.equal(await select("ios").evaluate(el => Boolean(el.closest("[inert]"))), true, "in-flight writes lock selection without dimming platforms");
    await select("ios").evaluate(el => (el as HTMLButtonElement).click());
    assert.equal(await selected(), "home-android");
    releaseSave!(); saveGate = undefined;
    assert.equal((await pendingSave).targetId, "home-android");
    assert.equal(await selected(), "home-android");
    assert.equal(await page.locator("#detail-plan-tab").getAttribute("aria-selected"), "true");
    await select("ios").click();
    assert.equal(await page.locator("#testing-content").inputValue(), "");
    await page.locator("#testing-content").fill("iOS 专属测试方案"); await save();
    await select("android").click();
    assert.equal(await page.locator("#testing-content").inputValue(), "Android 专属测试方案");
    await page.locator("#test-plan-attachment").setInputFiles({ name: "android-plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
    await select("ios").click(); assert.equal(await selected(), "home-android");
    const [upload] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/attachment")), page.locator("#upload-test-plan").click()]);
    assert.equal(upload.status(), 201);
    await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.includes("测试附件已上传"));
    await select("ios").click();
    assert.equal(await page.locator('#detail-plan-panel .detail-record').count(), 0);
    await select("android").click();
    assert.equal(await page.locator('#detail-plan-panel .detail-record').count(), 1);
    await page.locator("#detail-requirement-tab").click();
    await page.locator("#requirement-summary").fill("所有平台共用需求"); await save();
    await page.locator("#detail-files-tab").click();
    await select("server").click();
    await page.locator("#submission-version").fill("server-v2"); await save();
    await select("ios").click();
    assert.equal(await page.locator("#submission-version").inputValue(), "");
    assert.equal((await f.read(task.id)).submissions?.["home-server"]?.version, "server-v2");
    await page.locator("#detail-requirement-tab").click();
    assert.equal(await page.locator("#requirement-summary").inputValue(), "所有平台共用需求");
    await page.locator("#requirement-attachment").setInputFiles({ name: "shared-requirement.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 shared") });
    await page.locator("#detail-plan-tab").click();
    failUploadName = "retry-plan.pdf";
    await page.locator("#test-plan-attachment").setInputFiles([
      { name: "first-plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 first") },
      { name: failUploadName, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 retry") },
    ]);
    await page.locator("#upload-test-plan").click();
    await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.includes("已上传 1/2 个"));
    assert.equal(await page.locator("#detail-plan-file-name").innerText(), "retry-plan.pdf", "partial failure retains only the pending file");
    await page.locator("#detail-requirement-tab").click();
    assert.equal(await page.locator("#requirement-file-name").innerText(), "shared-requirement.pdf", "one upload queue cannot clear another");
    await page.locator("#detail-plan-tab").click();
    failUploadName = "";
    await page.locator("#upload-test-plan").click();
    await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent?.includes("测试附件已上传"));
    const attachments = (await f.json<{ attachments: Array<{ fileName: string; category: string; targetId?: string }> }>(`/api/v1/management/tasks/${task.id}`)).attachments;
    assert.deepEqual(attachments.filter(file => ["first-plan.pdf", "retry-plan.pdf"].includes(file.fileName)).map(file => ({ fileName: file.fileName, category: file.category, targetId: file.targetId })).sort((a, b) => a.fileName.localeCompare(b.fileName)), [
      { fileName: "first-plan.pdf", category: "testing", targetId: "home-ios" },
      { fileName: "retry-plan.pdf", category: "testing", targetId: "home-ios" },
    ], "retry uploads only the remaining file to its original platform and category");
    await select("android").click();
    assert.equal(await selected(), "home-ios", "the remaining requirement queue still protects platform switching");
    await page.locator("#detail-requirement-tab").click();
    await page.locator("#detail-requirement [data-file-picker-clear]").click();
    assert.equal(await page.locator("#save-state").isDisabled(), true, "successful saves and uploads leave a clean draft");
    await page.locator("#detail-plan-tab").click(); await select("android").click();
    await page.locator("#testing-content").fill("被移除平台的未保存草稿");
    await page.locator("#test-plan-attachment").setInputFiles({ name: "pending.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 pending") });
    await f.update(task.id, { linkedTargets: ["home-ios", "home-server"] });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "任务状态：平台已移除", exact: true }).waitFor();
    assert.equal(await page.locator("[data-detail-platform][aria-pressed=true]").count(), 0);
    await select("ios").click();
    assert.equal(await page.locator("[data-detail-platform][aria-pressed=true]").count(), 0, "orphaned drafts cannot leak into another platform");
    assert.equal((await f.read(task.id)).testing?.["home-android"]?.content, "Android 专属测试方案");
    await page.getByRole("button", { name: "任务状态：平台已移除", exact: true }).click();
    await page.getByRole("button", { name: "载入最新", exact: true }).click();
    await page.getByRole("button", { name: "放弃并重新载入", exact: true }).click();
    await f.update(task.id, { linkedTargets: ["home-android", "home-ios", "home-server"] });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await select("android").waitFor();
    assert.equal(await page.locator("[data-detail-platform][aria-pressed=true]").count(), 0, "re-adding a removed platform does not restore selection");
    await select("ios").click();
    await page.locator("#detail-execute-tab").click();
    await f.update(task.id, { linkedTargets: ["home-android", "home-server"] });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await select("ios").waitFor({ state: "detached" });
    assert.equal(await page.locator("[data-detail-platform][aria-pressed=true]").count(), 0, "removing the active platform clears selection");
    assert.equal(await page.locator("#advance-stage").isDisabled(), true);
    assert.equal(await page.locator("#advance-stage").innerText(), "请先选择平台");
    await f.update(task.id, { linkedTargets: ["home-server"] });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await select("android").waitFor({ state: "detached" });
    await page.locator("#detail-execute-tab").click();
    assert.equal(await page.locator("[data-detail-platform]").count(), 1);
    await page.locator("#close-evidence").click(); await open();
    assert.equal(await selected(), "home-server", "a one-platform task opens with its platform selected");
    await select("server").click(); assert.equal(await page.locator("#advance-stage").isEnabled(), true);
    await page.locator("#close-evidence").click(); await open();
    assert.equal(await selected(), "home-server");
    assert.deepEqual(errors, []);
  } finally { releaseSave?.(); await browser.close(); await f.close(); }
});
