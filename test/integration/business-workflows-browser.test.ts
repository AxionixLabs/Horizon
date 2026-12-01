import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { releaseFlowHttp, flowActor, flowTargets } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function status(page: Page, label: string) {
  await page.locator("#task-progress-status-select .custom-select-trigger").click();
  await page.getByRole("option", { name: label, exact: true }).click();
}
async function save(page: Page) {
  await page.locator("#save-state").click();
  await page.waitForFunction(() => document.querySelector("#detail-feedback")?.textContent === "任务状态已保存");
  await page.locator('#save-state[disabled]').waitFor();
}

for (const business of ["web", "productivity"] as const) {
  it(`${business}: renders only its work pages and preserves geometry and platform drafts`, { skip: !executablePath, timeout: 60_000 }, async () => {
    const f = await releaseFlowHttp(), browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
    const errors: string[] = [], reportReads: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.url().includes("/test-reports/workspace/data")) reportReads.push(request.url()); });
    try {
      const service = new ReleaseTestingService(f.repository);
      await service.updateProject(f.project.id, { business });
      const task = await f.create(flowTargets.slice(0, 2), `${business === "web" ? "Web" : "效能平台"}业务流程验证`);
      await page.route("**/*", async route => {
        if (new URL(route.request().url()).pathname === "/api/v1/auth/me") { const user = flowActor(); return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } }); }
        if (!await fulfillFrontend(route)) await route.continue();
      });
      await page.goto(`${f.base}/management#tasks`, { waitUntil: "networkidle" });
      await page.locator(`[data-task-open="${task.id}"]`).click();
      await page.locator("#close-evidence").waitFor();
      assert.equal(await page.locator("#task-report-entry").count(), 0);
      assert.equal(await page.locator("#detail-route .detail-stop").count(), 4);
      const labels = await page.locator("#detail-route .detail-stop-label").allTextContents();
      assert.deepEqual(labels, business === "web" ? ["待提测", "待测试", "测试环境", "待发布"] : ["待开发", "开发中", "自测", "待发布"]);
      const navigation = await page.locator(".detail-tabs").innerText();
      assert.doesNotMatch(navigation, business === "web" ? /自测内容/ : /测试方案|提测内容/);
      if (business === "productivity") {
        const initial = await page.locator(".evidence-dialog").boundingBox();
        await page.getByRole("tab", { name: "自测内容", exact: true }).click();
        assert.deepEqual(await page.locator(".evidence-dialog").boundingBox(), initial);
        assert.equal(await page.locator("#detail-self-test-panel textarea").count(), 1);
        assert.equal(await page.locator("#detail-self-test-panel input[type=file]").count(), 0);
        await page.locator("#self-testing-content").fill("验证导出、重复提交和异常恢复\n结果：通过");
        assert.equal(await page.locator("#advance-stage").isDisabled(), true, "unsaved notes prevent advancing");
        await save(page);
        await page.locator(`[data-detail-platform="${flowTargets[1]}"]:visible`).click();
        assert.equal(await page.locator("#self-testing-content").inputValue(), "");
        await page.locator("#self-testing-content").fill("iOS 独立自测内容"); await save(page);
        await page.locator(`[data-detail-platform="${flowTargets[0]}"]:visible`).click();
        assert.match(await page.locator("#self-testing-content").inputValue(), /异常恢复/);
        await page.locator("#close-evidence").click();
        await page.locator(`[data-task-open="${task.id}"]`).click(); await page.locator("#detail-self-test-tab").click();
        assert.match(await page.locator("#self-testing-content").inputValue(), /异常恢复/);
        await page.locator("#detail-execute-tab").click();
        await page.locator("#advance-stage").click();
        await page.waitForFunction(() => document.querySelector("#detail-route .is-current .detail-stop-label")?.textContent === "开发中");
        assert.equal(await page.locator("#task-progress-status-value").innerText(), "开发中");
        await status(page, "已完成"); await save(page); await page.locator("#advance-stage").click();
        await page.waitForFunction(() => document.querySelector("#detail-route .is-current .detail-stop-label")?.textContent === "自测");
        assert.equal(await page.locator("#task-progress-status-value").innerText(), "自测中");
        assert.equal(await page.locator("#advance-stage").isDisabled(), true);
        await status(page, "已暂停"); await page.locator("#task-blockers").fill("等待依赖服务"); await save(page);
        assert.equal(await page.locator("#advance-stage").isDisabled(), true);
        await status(page, "已完成"); await page.locator("#task-blockers").fill(""); await save(page);
        await page.locator("#advance-stage").click();
        await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent?.includes("确认已上线"));
        assert.equal((await f.read(task.id)).targetProgress![flowTargets[0]!]!.releaseState, "pending-release");
        await page.locator("#detail-self-test-tab").click();
      } else {
        await page.locator("#advance-stage").click();
        await page.waitForFunction(() => document.querySelector("#detail-route .is-current .detail-stop-label")?.textContent === "待测试");
        await page.locator("#advance-stage").click();
        await page.waitForFunction(() => document.querySelector("#detail-route .is-current .detail-stop-label")?.textContent === "测试环境");
        assert.equal(await page.locator("#task-progress-status-value").innerText(), "测试中");
        await status(page, "已完成"); await save(page); await page.locator("#advance-stage").click();
        await page.waitForFunction(() => document.querySelector("#advance-stage")?.textContent?.includes("确认已上线"));
        await page.getByRole("tab", { name: /测试方案/ }).click();
      }
      await mkdir(".artifacts/business-workflows", { recursive: true });
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const layout = await page.locator(".evidence-dialog").evaluate(element => {
          const rect = element.getBoundingClientRect(), close = element.querySelector(".detail-close")!.getBoundingClientRect();
          const stops = [...element.querySelectorAll(".detail-stop")].map(stop => stop.getBoundingClientRect());
          return { width: innerWidth, left: rect.left, right: rect.right, fits: rect.left >= 0 && rect.right <= innerWidth, overflow: element.scrollWidth > element.clientWidth + 1,
            closeGap: rect.right - close.right, sameRow: stops.every(stop => Math.abs(stop.top - stops[0]!.top) < 1), widths: stops.map(stop => stop.width) };
        });
        assert(layout.fits && !layout.overflow && layout.sameRow, JSON.stringify(layout));
        assert(layout.closeGap > 0 && layout.closeGap < 30, "close button stays at the right edge without a report placeholder");
        assert(Math.max(...layout.widths) - Math.min(...layout.widths) < 1);
        await page.screenshot({ path: `.artifacts/business-workflows/${business}-${width}.png` });
      }
      assert.deepEqual(reportReads, []); assert.deepEqual(errors, []);
    } finally { await page.close(); await browser.close(); await f.close(); }
  });
}
