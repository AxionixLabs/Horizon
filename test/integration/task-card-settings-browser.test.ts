import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { PLATFORM_DEFINITIONS } from "../../src/release-testing/catalog.js";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

test("card settings save platforms independently, preserve conflicts and use a stable six-column dialog", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const task = await f.create(["home-android", "home-ios"]);
  await f.update(task.id, { requirement: { source: "text", summary: "保留的需求" }, submissions: { "home-ios": { testFocus: "保留的提测内容" } } });
  const allTargets = PLATFORM_DEFINITIONS.filter(platform => platform.id !== "custom").map(platform => ({ id: `home-${platform.id}`, name: "Neewer Home", kind: platform.kind, platform: platform.id, enabled: true }));
  const project = (await f.repository.listProjects()).find(project => project.id === f.project.id)!;
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let failSave = false;
  const path = `/api/v1/management/tasks/${task.id}`;
  try {
    await page.route("**/*", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/v1/auth/me") { const user = flowActor("admin"); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (pathname === path && route.request().method() === "PATCH" && failSave) return route.fulfill({ status: 503, json: { error: "保存暂时不可用" } });
      if (!await fulfillFrontend(route)) await route.continue({ headers: { ...route.request().headers(), "x-test-actor": "admin" } });
    });
    const twoTargets = allTargets.filter(target => task.linkedTargets.includes(target.id));
    await f.repository.saveTargets(twoTargets);
    await f.repository.saveProject({ ...project, targets: twoTargets.map(target => target.id) });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    const open = async () => { await page.locator("[data-task-settings]").click(); await page.locator("#task-settings-modal").waitFor(); };
    const close = () => page.getByRole("button", { name: "关闭通用设置", exact: true }).click();
    const input = (id: string) => page.locator(`[data-task-target="home-${id}"]`);
    const geometry = () => page.locator(".task-settings-dialog").boundingBox();
    const save = async (status = 200) => {
      const [response] = await Promise.all([page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === "PATCH"), page.locator("#task-settings-save").click()]);
      assert.equal(response.status(), status);
      await page.waitForFunction(() => document.querySelector("#task-settings-save")?.getAttribute("aria-busy") === "false");
      return response.request().postDataJSON();
    };
    await open();
    const twoPlatformFrame = await geometry();
    assert.equal(await page.locator("#evidence-modal").count(), 0, "settings must not overlay task detail");
    await close();
    await f.repository.saveTargets(allTargets);
    await f.repository.saveProject({ ...project, targets: allTargets.map(target => target.id) });
    await page.reload({ waitUntil: "networkidle" }); await open();
    assert.deepEqual(await geometry(), twoPlatformFrame, "platform count must not resize the dialog");
    const rows = await page.locator(".task-settings-platform").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().y));
    assert.equal(rows.filter(y => y === rows[0]).length, 6);
    await mkdir(".artifacts/task-card-actions", { recursive: true });
    await page.screenshot({ path: ".artifacts/task-card-actions/settings-desktop.png" });
    await input("ios").uncheck();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await open(); assert.equal(await input("ios").isChecked(), true, "cancel discards unsaved platform changes");
    const savedButton = page.locator("#task-settings-save");
    const savedButtonFrame = await savedButton.boundingBox();
    await input("server").check();
    assert.match(await savedButton.getAttribute("class") ?? "", /save-needs-attention/);
    assert.deepEqual(await savedButton.boundingBox(), savedButtonFrame);
    await page.screenshot({ path: ".artifacts/task-card-actions/settings-unsaved.png" });
    failSave = true; await save(503);
    assert.equal(await input("server").isChecked(), true, "failed saves retain the draft");
    assert.match(await savedButton.getAttribute("class") ?? "", /save-needs-attention/, "failure keeps the save reminder");
    assert.match(await page.locator(".task-settings-footer [role=status]").innerText(), /保存暂时不可用/);
    failSave = false;
    const before = await f.read(task.id);
    const payload = await save();
    assert.deepEqual(Object.keys(payload).sort(), ["expectedUpdatedAt", "linkedTargets"]);
    assert.doesNotMatch(await savedButton.getAttribute("class") ?? "", /save-needs-attention/);
    const after = await f.read(task.id);
    assert.deepEqual(after.requirement, before.requirement);
    assert.deepEqual(after.submissions, before.submissions);
    assert.deepEqual(after.targetProgress?.["home-ios"], before.targetProgress?.["home-ios"]);
    await input("ai").check();
    await f.update(task.id, { requirement: { source: "text", summary: "另一人更新的需求" } });
    await save(400);
    assert.equal(await input("ai").isChecked(), true);
    assert.match(await page.locator(".task-settings-footer [role=status]").innerText(), /已被更新/);
    assert.equal((await f.read(task.id)).linkedTargets.includes("home-ai"), false, "stale settings must not overwrite current task data");
    await close(); await page.reload({ waitUntil: "networkidle" }); await open();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.locator(".task-settings-dialog").evaluate(dialog => dialog.scrollWidth > dialog.clientWidth);
      assert.equal(overflow, false);
      const fittingLabels = await page.locator(".task-settings-platform").evaluateAll(nodes => nodes.every(node => {
        const label = node.getBoundingClientRect(), content = node.querySelector(":scope > span")!.getBoundingClientRect();
        return content.left >= label.left && content.right <= label.right + 1;
      }));
      assert.equal(fittingLabels, true, "long platform names must remain inside their own grid cell");
      assert.equal(await page.locator("#task-settings-save").isVisible(), true);
      await page.screenshot({ path: `.artifacts/task-card-actions/settings-${width}.png` });
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

test("advancement stays available across work pages and only advances the selected platform", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  try {
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.locator('[data-platform-focus="home-ios"]').click();
    for (const view of ["execute", "requirement", "files", "plan", "records"]) {
      await page.locator(`#detail-${view}-tab`).click();
      assert.equal(await page.locator("#advance-stage").isEnabled(), true);
      assert.match((await page.locator("#advance-stage").getAttribute("aria-label")) ?? "", /iOS/);
      assert.equal(await page.locator("#preview-task-notification").count(), view === "execute" ? 1 : 0);
    }
    await page.locator("#detail-requirement-tab").click();
    const saveButton = page.locator("#save-state");
    const saveFrame = await saveButton.boundingBox();
    await page.locator("#requirement-summary").fill("需求保存不应改动平台配置");
    assert.match(await saveButton.getAttribute("class") ?? "", /save-needs-attention/);
    assert.deepEqual(await saveButton.boundingBox(), saveFrame, "the reminder does not change button geometry");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(await saveButton.evaluate(button => getComputedStyle(button, "::after").animationName), "task-save-attention");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mkdir(".artifacts/task-card-actions", { recursive: true });
    await page.screenshot({ path: ".artifacts/task-card-actions/detail-unsaved.png" });
    assert.equal(await page.locator("#advance-stage").isDisabled(), true, "unsaved edits block advancement on every page");
    const [saveResponse] = await Promise.all([page.waitForResponse(response => response.request().method() === "PATCH"), page.locator("#save-state").click()]);
    assert.equal(Object.hasOwn(saveResponse.request().postDataJSON(), "linkedTargets"), false);
    await page.waitForFunction(() => document.querySelector("#save-state")?.getAttribute("aria-busy") === "false");
    assert.doesNotMatch(await saveButton.getAttribute("class") ?? "", /save-needs-attention/);
    for (const view of ["requirement", "plan"]) {
      await page.locator(`#detail-${view}-tab`).click();
      const [response] = await Promise.all([page.waitForResponse(response => response.url().endsWith("/advance")), page.locator("#advance-stage").click()]);
      assert.equal(response.status(), 200);
      assert.equal(response.request().postDataJSON().targetId, "home-ios");
      await page.waitForFunction(() => !document.querySelector(".detail-advance-slot")?.hasAttribute("inert"));
      assert.equal(await page.locator(`#detail-${view}-tab`).getAttribute("aria-selected"), "true");
    }
    const result = await f.read(task.id);
    assert.equal(result.targetProgress?.["home-ios"]?.currentProgress, "test-running");
    assert.equal(result.targetProgress?.["home-android"]?.currentProgress, "to-submit");
  } finally { await browser.close(); await f.close(); }
});

test("card deletion confirms on the board, retains failed deletions and removes the successful task", { skip: !executablePath }, async () => {
  const f = await releaseFlowHttp();
  const task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  let failDelete = true;
  let releaseDelete: (() => void) | undefined;
  let deleteGate: Promise<void> | undefined;
  try {
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (route.request().method() === "DELETE") {
        if (failDelete) return route.fulfill({ status: 503, json: { error: "删除暂时不可用" } });
        if (deleteGate) await deleteGate;
      }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.locator("[data-task-delete]").click();
    assert.equal(await page.locator("[role=dialog]:visible").count(), 1);
    assert.equal(await page.locator("#evidence-modal").count(), 0);
    await page.locator("#confirm-cancel").click();
    assert(await f.repository.findCandidate(task.id));
    await page.locator("[data-task-delete]").click(); await page.locator("#confirm-accept").click();
    await page.getByText("删除暂时不可用", { exact: true }).waitFor();
    assert(await f.repository.findCandidate(task.id));
    assert.equal(await page.locator("[data-task-delete]").isEnabled(), true);
    failDelete = false;
    deleteGate = new Promise(resolve => { releaseDelete = resolve; });
    await page.locator("[data-task-delete]").click(); await page.locator("#confirm-accept").click();
    await page.locator("[data-task-open]").click();
    await page.locator("#evidence-modal").waitFor();
    releaseDelete!();
    await page.locator(`[data-task-id="${task.id}"]`).waitFor({ state: "detached" });
    assert.equal(await f.repository.findCandidate(task.id), undefined);
    await page.locator("#evidence-modal").waitFor({ state: "detached" });
    assert.equal(await page.locator("body").evaluate(body => body.classList.contains("task-detail-open")), false);
  } finally { releaseDelete?.(); await browser.close(); await f.close(); }
});
