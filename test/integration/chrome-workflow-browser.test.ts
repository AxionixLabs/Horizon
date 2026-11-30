import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { releaseFlowHttp, flowActor } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import type { DeliveryProject, ReleaseCandidate, SoftwareTarget } from "../../src/release-testing/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("binds Chrome to an existing Web task and completes its workflow with a visible logo", { skip: !executablePath, timeout: 60_000 }, async () => {
  const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  try {
    const project = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "ERP Chrome", business: "web", owner: "负责人" }, "root", 201);
    let task = await f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId: project.id, title: "Chrome 浏览器流程验收", assignees: { ownerId: "owner-person", supportIds: [], relatedIds: [] } }, "root", 201);
    assert.deepEqual(task.linkedTargets, []);
    const target: SoftwareTarget = { id: "browser-chrome-erp", name: project.name, kind: "browser", platform: "chrome", enabled: true };
    const targets = await f.json<SoftwareTarget[]>("/api/v1/management/targets", "PATCH", { targets: [...await f.repository.listTargets(), target] });
    assert.equal(targets.find(item => item.id === target.id)?.kind, "browser");
    assert.equal((await f.repository.listProjects()).find(item => item.id === project.id)?.business, "web");
    task = await f.update(task.id, { linkedTargets: [target.id], expectedUpdatedAt: task.updatedAt });
    assert.equal(task.assignees?.ownerId, "owner-person");
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
      if (!await fulfillFrontend(route)) await route.continue();
    });
    await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
    await page.locator(`[data-task-open="${task.id}"]`).click();
    await page.locator("#detail-route").waitFor();
    assert.deepEqual(await page.locator("#detail-route .detail-stop-label").allTextContents(), ["待提测", "待测试", "测试环境", "待发布"]);
    const logo = page.locator("#advance-stage img");
    assert(await logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0 && image.src.includes("image/svg+xml")));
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
    await mkdir(".artifacts/chrome-workflow", { recursive: true });
    await page.screenshot({ path: ".artifacts/chrome-workflow/desktop.png" });
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.locator(".evidence-dialog").evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    }
    await page.screenshot({ path: ".artifacts/chrome-workflow/mobile.png" });
    await page.locator("#advance-stage").click();
    await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent?.includes("已上线") && (document.querySelector("#advance-stage") as HTMLButtonElement)?.disabled);
    assert.equal((await f.read(task.id)).targetProgress?.[target.id]?.releaseState, "launched");
    assert((await f.repository.listEvidence(task.id)).some(item => item.activity?.type === "advance" && item.activity.platform === "chrome"));
    await page.reload({ waitUntil: "networkidle" });
    assert.equal((await f.read(task.id)).targetProgress?.[target.id]?.releaseState, "launched");
    assert.deepEqual(errors, []);
  } finally { await page.close(); await browser.close(); await f.close(); }
});
