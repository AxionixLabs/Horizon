import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { releaseFlowHttp, flowActor } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { DeliveryProject, ReleaseCandidate, SoftwareTarget } from "../../src/release-testing/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("keeps four ERP platforms independent with browser compatibility choices and visible logos", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const project = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "ERP", business: "web", owner: "负责人" }, "root", 201);
    let task = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: project.id, title: "跨系统业务流程验收", assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "root", 201);
    assert.deepEqual(task.linkedTargets, []);
    const erpTargets: SoftwareTarget[] = ["q7", "q8", "q9", "p1"].map(platform => ({ id: `erp-${platform}`, name: project.name, kind: "erp", platform: platform as SoftwareTarget["platform"], enabled: true }));
    const target = erpTargets[0]!;
    const targets = await f.json<SoftwareTarget[]>("/api/v1/management/targets", "PATCH", { targets: [...await f.repository.listTargets(), ...erpTargets] });
    assert.equal(targets.find(item => item.id === target.id)?.kind, "erp");
    await f.json("/api/v1/management/targets", "PATCH", { targets: [{ id: "chrome", name: "ERP", kind: "browser", platform: "chrome", enabled: true }] }, "root", 400);
    assert.equal((await f.repository.listProjects()).find(item => item.id === project.id)?.business, "web");
    task = await f.update(task.id, { linkedTargets: erpTargets.map(item => item.id), expectedUpdatedAt: task.updatedAt });
    assert.equal(task.assignees?.ownerId, "owner-person");
    const browsers = ["browser-Chrome", "browser-Edge", "browser-Safari", "browser-Firefox"];
    for (const item of erpTargets) assert.deepEqual(task.testing?.[item.id]?.compatibilityVersionIds, browsers);
    await mkdir(".artifacts/erp-browsers", { recursive: true });
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.locator(`[data-task-id="${task.id}"] [data-platform-focus="${target.id}"]`).click();
    await page.locator("#detail-route").waitFor();
    assert.deepEqual(await page.locator("#detail-route .detail-stop-label").allTextContents(), ["待提测", "待测试", "测试环境", "待发布"]);
    const logo = page.locator("#advance-stage img");
    assert(await logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0 && image.src.includes("image/svg+xml")));
    await page.locator('[data-detail-tab="plan"]').click();
    const compatibility = page.locator('.detail-compatibility');
    assert.deepEqual(await compatibility.locator('input').evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).checked)), [true, true, true, true]);
    assert(await compatibility.locator('img').evaluateAll(nodes => nodes.length === 4 && nodes.every(node => (node as HTMLImageElement).complete && (node as HTMLImageElement).naturalWidth > 0)));
    await page.getByRole('checkbox', { name: '浏览器 Safari', exact: true }).uncheck();
    await page.locator('#save-state').click();
    await page.waitForFunction(() => document.querySelector('#detail-feedback')?.textContent === '任务状态已保存');
    const saved = await f.read(task.id);
    assert.deepEqual(saved.testing?.[target.id]?.compatibilityVersionIds, browsers.filter(id => id !== 'browser-Safari'));
    for (const item of erpTargets.slice(1)) assert.deepEqual(saved.testing?.[item.id]?.compatibilityVersionIds, browsers);
    await page.screenshot({ path: '.artifacts/erp-browsers/plan-desktop.png' });
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.locator('.evidence-dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
      assert(await compatibility.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    }
    await page.screenshot({ path: '.artifacts/erp-browsers/plan-mobile.png' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-detail-tab="execute"]').click();
    for (const expected of ["待测试", "测试环境"]) {
      await page.locator("#advance-stage").click();
      await page.waitForFunction(label => document.querySelector("#detail-route .is-current .detail-stop-label")?.textContent === label, expected);
    }
    assert(await page.locator("#advance-stage").isDisabled());
    await page.locator("#task-progress-status-select .custom-select-trigger").click();
    await page.getByRole("option", { name: "已完成", exact: true }).click();
    await page.locator("#save-state").click();
    await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "任务状态已保存");
    await page.locator("#advance-stage").click();
    await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent?.includes("确认已上线"));
    await page.screenshot({ path: ".artifacts/erp-browsers/workflow-desktop.png" });
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.locator(".evidence-dialog").evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    }
    await page.screenshot({ path: ".artifacts/erp-browsers/workflow-mobile.png" });
    await page.locator("#advance-stage").click();
    await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent?.includes("已上线") && (document.querySelector("#advance-stage") as HTMLButtonElement)?.disabled);
    assert.equal((await f.read(task.id)).targetProgress?.[target.id]?.releaseState, "launched");
    assert((await f.repository.listEvidence(task.id)).some(item => item.activity?.type === "advance" && item.activity.platform === "q7"));
    for (const item of erpTargets.slice(1)) assert.equal((await f.read(task.id)).targetProgress?.[item.id]?.currentProgress, "to-submit");
    await page.reload({ waitUntil: "networkidle" });
    assert.equal((await f.read(task.id)).targetProgress?.[target.id]?.releaseState, "launched");
    assert.deepEqual(errors, []);
  } finally { await page.close(); await browser.close(); await f.close(); }
});

it("labels each business sun on hover and keyboard focus without shifting the scene", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  try {
    await f.json("/api/v1/management/projects", "POST", { name: "ERP", business: "web", owner: "负责人" }, "root", 201);
    await f.json("/api/v1/management/projects", "POST", { name: "Framix", business: "productivity", owner: "负责人" }, "root", 201);
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    const scene = page.locator(".galaxy-scene"), annotation = page.locator(".galaxy-annotation.is-visible");
    await page.locator('.galaxy-star[data-system="web"]').waitFor();
    const before = await scene.boundingBox();
    await mkdir(".artifacts/erp-browsers", { recursive: true });
    for (const [id, name] of [["app", "App"], ["web", "Web"], ["productivity", "效能平台"]]) {
      const sun = page.locator(`.galaxy-star[data-system="${id}"]`);
      await sun.hover();
      await page.waitForFunction(name => document.querySelector(".galaxy-annotation.is-visible")?.textContent === name, name);
      assert.deepEqual(await scene.boundingBox(), before);
      await scene.screenshot({ path: `.artifacts/erp-browsers/sun-${id}.png` });
      await page.mouse.move(0, 0);
      await page.waitForFunction(() => !document.querySelector(".galaxy-annotation.is-visible"));
      await page.keyboard.press("Tab");
      await sun.focus();
      await page.waitForFunction(name => document.querySelector(".galaxy-annotation.is-visible")?.textContent === name, name);
      assert.equal(await annotation.innerText(), name);
      await sun.evaluate(element => element.blur());
    }
  } finally { await page.close(); await browser.close(); await f.close(); }
});
