import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { flowActor, releaseFlowHttp } from "../helpers/release-flow-http.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
it("edits names and priorities in the task draft with responsive layout, loss protection, permissions and report warnings", { skip: !executablePath, timeout: 60000 }, async () => {
  const owner = { ...flowActor("member"), personnelUserId: "owner-user" };
  const f = await releaseFlowHttp([], { owner }), task = await f.create();
  const browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  let actor = "admin", failSave = false;
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/auth/me") {
      const user = actor === "owner" ? owner : flowActor(actor);
      return route.fulfill({ json: { user, permissions: user.permissions, groups: [] } });
    }
    if (failSave && route.request().method() === "PATCH" && url.pathname.endsWith(`/tasks/${task.id}`)) {
      failSave = false; return route.fulfill({ status: 503, json: { error: "暂时无法保存，请重试" } });
    }
    if (!await fulfillFrontend(route)) await route.continue({ headers: { ...route.request().headers(), "x-test-actor": actor } });
  });
  const open = async (id = task.id) => { await page.goto(`${f.base}/management?task=${id}#tasks`, { waitUntil: "networkidle" }); await page.locator("#evidence-modal").waitFor(); };
  const priority = async (value: string) => {
    await page.locator("#task-priority-select > button").click();
    await page.locator(`#task-priority-options [data-value="${value}"]`).click();
  };
  const save = async (status = 200, id = task.id) => {
    const response = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/tasks/${id}`));
    await page.locator("#save-state").click(); const result = await response;
    assert.equal(result.status(), status, await result.text());
    await page.waitForFunction(() => document.querySelector("#save-state")?.getAttribute("aria-busy") !== "true");
    return result.request().postDataJSON() as Record<string, unknown>;
  };
  try {
    await open();
    assert.doesNotMatch(await page.locator(".detail-context").innerText(), /P[0-3]/);
    assert.equal(await page.locator(".detail-title-field button").count(), 0, "title editing has no extra buttons");
    await page.getByRole("textbox", { name: "任务名称", exact: true }).click();
    assert.equal(await page.locator("#task-title").evaluate(node => node === document.activeElement), true);
    await page.locator("#task-title").fill("   "); await page.locator("#save-state").click();
    assert.equal(await page.locator("#task-title-error").innerText(), "任务名称不能为空");
    assert.equal(await page.locator("#task-title").evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator("#detail-feedback").innerText(), "");
    assert.equal((await f.read(task.id)).title, task.title);
    await priority("P0"); await page.locator("#task-planned-completion").fill("2026-12-15");
    await page.locator("#task-title").fill(task.title);
    assert.equal(await page.locator("#task-title-error").count(), 0);
    assert.equal(await page.locator("#detail-feedback").innerText(), "");
    assert.equal(await page.locator("#task-priority").inputValue(), "P0");
    assert.equal(await page.locator("#task-planned-completion").inputValue(), "2026-12-15");
    assert.equal(await page.locator("#evidence-title").innerText(), task.title);
    const title = "Neewer Home · 跨平台连接稳定性与设备兼容回归";
    await page.locator("#task-title").fill("多行粘贴\n标题");
    assert.equal(await page.locator("#task-title").inputValue(), "多行粘贴 标题");
    await page.locator("#task-title").fill(title);
    await page.locator("#task-title").press("Enter");
    assert.equal(await page.locator("#task-title").evaluate(node => node === document.activeElement), false);
    assert.equal((await f.read(task.id)).title, task.title, "Enter leaves the title draft without saving");
    await page.locator("#detail-requirement-tab").click();
    await page.locator("#detail-requirement textarea").fill("保留同一次编辑的需求草稿");
    await page.locator("#detail-execute-tab").click();
    await page.mouse.click(2, 2); await page.locator("#confirm-cancel").click();
    assert.equal(await page.locator("#task-title").inputValue(), title);
    assert.equal((await f.read(task.id)).priority, task.priority, "selection and blur do not autosave");
    failSave = true; await save(503);
    assert.equal(await page.locator("#task-title").inputValue(), title);
    assert.equal(await page.locator("#task-priority").inputValue(), "P0");
    const payload = await save();
    assert.equal(payload.title, title); assert.equal(payload.priority, "P0"); assert.equal(payload.expectedUpdatedAt, task.updatedAt);
    assert.equal(await page.locator("#task-title").inputValue(), title, "saved title remains directly editable");
    const saved = await f.read(task.id);
    assert.equal(saved.title, title); assert.equal(saved.priority, "P0");
    assert.equal(saved.plannedCompletionDate, "2026-12-15"); assert.equal(saved.requirement?.summary, "保留同一次编辑的需求草稿");
    await page.locator("#detail-records-tab").click();
    assert.match(await page.locator("#detail-records").innerText(), /修改任务名称/);
    assert.match(await page.locator("#detail-records").innerText(), /调整优先级/);
    await page.locator("#close-evidence").click();
    const card = page.locator(`[data-task-id="${task.id}"]`);
    assert.match(await card.innerText(), /跨平台连接稳定性/);
    assert.equal(await card.getByLabel("优先级 P0", { exact: true }).count(), 1);
    await open();
    await page.locator("#task-title").fill("保留我的并发草稿");
    await f.update(task.id, { priority: "P2" }, "admin");
    await save(400);
    assert.equal(await page.locator("#task-title").inputValue(), "保留我的并发草稿");
    assert.equal((await f.read(task.id)).title, title);
    await page.locator("#close-evidence").click(); await page.locator("#confirm-accept").click();
    await prepareTaskStage(new ReleaseTestingService(f.repository), task.id, { progress: "release-flow" });
    const report = await f.generate(task.id, 201, "root", ["home-android"]); await f.submit(report.id);
    await open();
    const headerBeforeWarning = await page.locator(".detail-header").boundingBox();
    await priority("P1");
    assert.match(await page.locator("#detail-task-status").innerText(), /Android将退回报告准备/);
    assert.deepEqual(await page.locator(".detail-header").boundingBox(), headerBeforeWarning, "report warnings share the fixed metadata line");
    await mkdir(".artifacts/task-metadata", { recursive: true });
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.locator("#close-evidence").focus();
      const frame = () => page.locator(".detail-header, .detail-tabs, .detail-footer, #stream-body").evaluateAll(nodes => nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
      }));
      const beforeFocus = await frame();
      await page.getByRole("textbox", { name: "任务名称", exact: true }).focus();
      assert.deepEqual(await frame(), beforeFocus, "focusing the title never moves or covers the task summary");
      await page.locator("#task-title").fill(title.repeat(4));
      assert.deepEqual(await frame(), beforeFocus, "long names stay inside the fixed title area");
      const titleStyle = await page.locator("#task-title").evaluate(node => {
        const style = getComputedStyle(node), dates = document.querySelector(".detail-dates")!;
        return { outline: style.outlineStyle, shadow: style.boxShadow, top: style.borderTopWidth, bottom: style.borderBottomWidth,
          overlaps: node.getBoundingClientRect().bottom > dates.getBoundingClientRect().top, fits: node.scrollWidth <= node.clientWidth };
      });
      assert.deepEqual(titleStyle, { outline: "none", shadow: "none", top: "0px", bottom: "1px", overlaps: false, fits: true });
      await page.locator("#task-title").fill(title);
      const fields = page.locator(".detail-schedule-fields"); await fields.scrollIntoViewIfNeeded();
      assert.equal(await fields.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      assert.equal(await page.locator(".detail-header").evaluate(node => node.scrollWidth <= node.clientWidth), true);
      const [p, planned, actual] = await Promise.all([page.locator("#task-priority-select").boundingBox(), page.locator("#task-planned-completion").boundingBox(), page.locator("#task-actual-completion").boundingBox()]);
      assert(p && planned && actual);
      if (width > 640) {
        assert(p.x < planned.x && planned.x < actual.x);
        assert(Math.abs(p.y - planned.y) <= 1 && Math.abs(planned.y - actual.y) <= 1, "controls share one baseline");
        assert(Math.abs(p.width - planned.width) <= 1 && Math.abs(planned.width - actual.width) <= 1, "all three fields have equal widths");
        assert.equal(p.height, planned.height); assert.equal(planned.height, actual.height);
      } else assert(p.y < planned.y && planned.y < actual.y);
      await page.locator("#evidence-modal").screenshot({ path: `.artifacts/task-metadata/edit-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 }); await save();
    assert.equal((await f.read(task.id)).targetProgress!["home-android"]!.releaseState, "report-preparation");
    actor = "owner"; await open();
    assert.equal(await page.locator("#task-title").count(), 0);
    assert.equal(await page.locator("#task-priority-select > button").isDisabled(), true);
    assert.equal(await page.locator("#task-planned-completion").isDisabled(), false);
    const current = await f.read(task.id);
    await f.repository.saveCandidate({ ...current, archivedAt: new Date().toISOString() }); actor = "root"; await open();
    assert.equal(await page.locator("#task-title").count(), 0);
    assert.equal(await page.locator("#task-priority-select > button").isDisabled(), true);
    const emptyTask = await f.create([], "未关联平台的任务"); await open(emptyTask.id);
    await page.locator("#task-title").fill("未关联平台也能修改名称"); await priority("P0"); await save(200, emptyTask.id);
    await page.locator("#detail-records-tab").click();
    assert.match(await page.locator("#detail-records").innerText(), /修改任务名称/);
    assert.match(await page.locator("#detail-records").innerText(), /调整优先级/);
    assert.deepEqual(errors, []);
  } catch (error) { await mkdir(".artifacts/task-metadata", { recursive: true }); await page.screenshot({ path: ".artifacts/task-metadata/failure.png" }); throw error; }
  finally { await browser.close(); await f.close(); }
});
