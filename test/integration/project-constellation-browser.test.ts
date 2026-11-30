import { createTestReportsModule } from "../../src/test-reports/module.js";
import { prepareTaskStage, updatePlatformStatuses } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../helpers/authenticated-server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

describe("project constellation", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ executablePath, headless: true }); });
  after(async () => { await browser?.close(); });

  async function expandHero(page: Page) {
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".project-constellation") || document.querySelector(".task-header-unavailable strong"));
    await page.locator(".task-hero-panel").evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
  }

  async function fixture(empty = false, reducedMotion: "reduce" | "no-preference" = "reduce", expanded = true, prepare?: (page: Page) => Promise<void>) {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    if (!empty) {
      await service.saveTargets(["镜头控制", "灯光工作台", "远程协作", "素材中心", "设备管理", "直播助手", "项目名称很长时仍然完整保留"].map((name, index) => ({ id: `target-${index}`, name, platform: "ios", kind: "app" as const, enabled: true })));
      const projects = (await service.board()).projects;
      for (const project of projects.slice(0, 2)) {
        await service.createCandidate({ projectId: project.id, title: `${project.name}连接回归`, owner: "负责人", linkedTargets: project.targets });
      }
    }
    const app = createRelayApplication([createManagementUiModule(), createReleaseTestingModule(repository), createTestReportsModule({ releaseRepository: repository })]);
    await app.initialize();
    const server = createRelayHttpServer({ releaseId: "constellation-test", access: { trustedWebhookIps: [] }, notificationQueue: { driver: "inline" } }, app);
    const base = await listenForBrowser(server);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.setDefaultTimeout(6000);
    await prepare?.(page);
    await page.goto(base + "/management#tasks", { waitUntil: "networkidle" });
    assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "false", "entering tasks starts folded");
    if (expanded) await expandHero(page);
    return { page, service, errors, async close() { await context.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
  }

  it("folds the hero continuously without scrolling or rebuilding its contents and handles rapid reversal", async () => {
    const f = await fixture(false, "no-preference");
    try {
      const { page, service } = f;
      const project = (await service.board()).projects[0]!;
      for (let index = 0; index < 12; index++) await service.createCandidate({ projectId: project.id, title: `滚动检查 ${index}`, owner: "负责人", linkedTargets: project.targets });
      await page.locator("#refresh").click();
      const toggle = page.locator(".task-hero-toggle"), panel = page.locator(".task-hero-panel");
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      await page.locator(".task-header-content").evaluate(node => { (node as HTMLElement).dataset.identity = "retained"; });
      const angle = await page.locator(".constellation-meridian").first().getAttribute("d");
      await page.evaluate(() => scrollTo(0, 40));
      const animate = () => page.evaluate(async () => {
        const button = document.querySelector<HTMLButtonElement>(".task-hero-toggle")!;
        const content = document.querySelector(".task-hero-panel")!;
        const board = document.querySelector("#execution")!;
        const frames: { height: number; boardTop: number; buttonTop: number; scroll: number; width: number }[] = [];
        const start = performance.now();
        button.click();
        do {
          await new Promise<number>(resolve => requestAnimationFrame(resolve));
          frames.push({ height: content.getBoundingClientRect().height, boardTop: board.getBoundingClientRect().top, buttonTop: button.getBoundingClientRect().top, scroll: scrollY, width: board.getBoundingClientRect().width });
        } while (performance.now() - start < 450);
        return frames;
      });
      for (const expanding of [false, true]) {
        const frames = await animate();
        assert.ok(new Set(frames.map(frame => Math.round(frame.height))).size > 4, `the fold has intermediate frames: ${frames.map(frame => frame.height.toFixed(1)).join(", ")}`);
        for (let index = 1; index < frames.length; index++) {
          const previous = frames[index - 1]!, current = frames[index]!;
          assert.ok(expanding ? current.height >= previous.height - .1 : current.height <= previous.height + .1, "height moves in one direction");
          assert.ok(Math.abs((current.boardTop - current.height) - (previous.boardTop - previous.height)) < 1, "tasks follow the fold without a jump");
          assert.equal(current.buttonTop, frames[0]!.buttonTop);
          assert.equal(current.scroll, 40);
          assert.equal(current.width, frames[0]!.width);
        }
        assert.equal(await toggle.getAttribute("aria-expanded"), String(expanding));
        assert.equal(await panel.evaluate(node => (node as HTMLElement).inert), !expanding);
      }
      assert.equal(await page.locator(".task-header-content").getAttribute("data-identity"), "retained");
      assert.equal(await page.locator(".constellation-meridian").first().getAttribute("d"), angle, "manual pause and the angle survive folding");
      await page.evaluate(async () => {
        const button = document.querySelector<HTMLButtonElement>(".task-hero-toggle")!;
        for (let index = 0; index < 3; index++) {
          button.click();
          await new Promise<void>(resolve => requestAnimationFrame(() => { requestAnimationFrame(() => resolve()); }));
        }
      });
      await page.waitForFunction(() => document.querySelector(".task-hero-panel")!.getBoundingClientRect().height === 44);
      await toggle.focus();
      await page.keyboard.press("Tab");
      assert.equal(await panel.evaluate(node => node.contains(document.activeElement)), false, "collapsed controls are not keyboard reachable");
      await toggle.press("Space");
      await page.waitForFunction(() => document.querySelector(".task-hero-toggle")!.getAttribute("aria-expanded") === "true");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("starts folded on every entry, preserves the view on refresh and restores the chart across sizes", async () => {
    const f = await fixture(false, "reduce", false);
    try {
      const { page, service } = f;
      const toggle = page.locator(".task-hero-toggle"), panel = page.locator(".task-hero-panel");
      await page.locator(".task-header-content").waitFor({ state: "hidden" });
      const path = page.locator(".constellation-meridian").first();
      assert.equal(await path.count(), 0, "a never-opened chart does not mount its renderer");
      await page.locator(".project-switcher-trigger").click();
      const project = (await service.board()).projects[1]!;
      await page.locator(`.project-switcher-item[data-project-id="${project.id}"]`).click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "false", "changing project does not unfold the hero");
      await page.locator("#refresh").click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      await expandHero(page);
      await page.locator("#refresh").click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true", "data refresh does not reset the current view");
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "false", "returning to tasks requires manual expansion");
      await expandHero(page);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await toggle.getAttribute("aria-expanded"), "false", "reloading an expanded hero starts folded");
      await mkdir(".artifacts/task-hero", { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const hero = (await page.locator(".task-hero").boundingBox())!, board = (await page.locator("#execution").boundingBox())!, button = (await toggle.boundingBox())!;
        assert.equal(hero.width, board.width);
        assert.equal(hero.height, 44);
        assert.equal(hero.x + hero.width - button.x - button.width, 12);
        assert.equal(await page.locator(".task-hero").getByRole("button").count(), 1, "only the fold icon is exposed when closed");
        assert.equal(await page.locator(".task-hero").evaluate(node => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
        assert.equal(await panel.evaluate(node => node.getBoundingClientRect().height), 44);
        assert.ok(await panel.evaluate(node => getComputedStyle(node).transitionDuration.split(",").every(value => parseFloat(value) < .001)), "reduced motion removes folding animation");
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: `.artifacts/task-hero/folded-${width}.png`, fullPage: true });
        await expandHero(page);
        const card = (await page.locator(".task-header-content").boundingBox())!;
        const controls = await page.locator(".task-hero-toolbar button").evaluateAll(buttons => buttons.map(node => {
          const box = node.getBoundingClientRect();
          return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
        }));
        assert.equal(controls.length, 4);
        for (const control of controls) {
          assert.ok(control.x >= card.x && control.right <= card.x + card.width && control.y >= card.y && control.bottom <= card.y + card.height, "every control belongs inside the card");
          assert.equal(control.y, controls[0]!.y);
          assert.equal(control.height, 28);
          assert.equal(control.width, 28);
        }
        assert.deepEqual(await toggle.boundingBox(), button, "folding never changes the icon anchor");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: `.artifacts/task-hero/expanded-${width}.png`, fullPage: true });
        await toggle.click();
      }
      await toggle.click();
      await page.mouse.move(10, 10);
      const start = await path.getAttribute("d");
      try {
        await page.waitForFunction(value => document.querySelector(".constellation-meridian")?.getAttribute("d") !== value, start);
      } catch (error) {
        const state = await page.evaluate(() => ({
          hidden: document.hidden, scrollY, focused: document.activeElement?.outerHTML,
          hero: document.querySelector(".task-hero")?.getBoundingClientRect().toJSON(),
          playing: document.querySelector(".constellation-controls button")?.getAttribute("aria-label"),
          hovering: [...document.querySelectorAll(".constellation-scene :hover")].map(element => element.className),
        }));
        assert.fail(`${String(error)}; chart state: ${JSON.stringify(state)}`);
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("shares business and project scope with the task list and preserves it across data refreshes", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      const board = await service.board(), web = board.projects[1]!, empty = board.projects[2]!;
      await service.updateProject(web.id, { business: "web" });
      await service.saveTargets(board.targets.map(target => web.targets.includes(target.id) ? { ...target, platform: "android" } : target));
      await page.locator("#refresh").click();
      await page.locator('[data-platform-filter="ios"]').click();
      assert.equal(await page.locator(".task-card").count(), 1);
      await page.locator(".project-switcher-trigger").click();
      await page.locator('[data-business-id="web"]').click();
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), "Web");
      assert.equal(await page.locator('[data-platform-filter="all"]').getAttribute("aria-pressed"), "true", "scope selection clears the previous platform filter");
      assert.equal(await page.locator('[data-platform-filter="ios"]').count(), 0);
      const first = board.candidates.find(task => task.projectId === web.id)!;
      const card = page.locator(`[data-task-id="${first.id}"]`);
      await card.evaluate(node => { (node as HTMLElement).dataset.identity = "retained"; });
      await service.createCandidate({ projectId: web.id, title: "新 Web 任务", owner: "负责人", linkedTargets: web.targets });
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelectorAll(".task-card").length === 2);
      assert.equal(await card.getAttribute("data-identity"), "retained");
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), "Web");
      assert.equal(await page.locator(`[data-constellation-project="${web.id}"]`).getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "true");
      await page.locator(".project-switcher-trigger").click();
      await page.locator('[data-business-id="community"]').click();
      assert.equal(await page.locator(".task-card").count(), 0);
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), "家园");
      await page.locator(".project-switcher-trigger").click();
      await page.locator(`.project-switcher-item[data-project-id="${empty.id}"]`).click();
      await service.deleteProject(empty.id);
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelector("#project-workspace-title button > span:not([aria-hidden])")?.textContent === "全部任务");
      assert.equal(await page.locator(".task-card").count(), 3);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("contains asynchronous scene failures, retains task attention and recovers without rebuilding the list", async () => {
    const f = await fixture(false, "no-preference");
    try {
      const { page, service } = f;
      const task = (await service.board()).candidates[0]!;
      await prepareTaskStage(service, task.id, { progress: "test-running", progressStatus: "blocked", blockers: ["待确认"] });
      await page.locator("#refresh").click();
      await page.locator(".hero-attention").waitFor();
      await page.locator("#execution").evaluate(node => { (node as HTMLElement).dataset.identity = "retained"; });
      const beforeFailure = await page.locator("#execution").boundingBox();
      await page.mouse.move(10, 10);
      await page.locator(".constellation-meridian").first().evaluate(node => {
        node.setAttribute = () => { throw new Error("Injected draw failure"); };
      });
      await page.locator(".task-header-unavailable").waitFor();
      assert.deepEqual(await page.locator("#execution").boundingBox(), beforeFailure, "a scene failure keeps the task list in place");
      assert.equal(await page.getByText("页面未能正常载入", { exact: true }).count(), 0);
      assert.equal(await page.locator(".task-header-tools button").count(), 0, "unmount removes portal controls");
      await page.locator(`[data-attention-task="${task.id}"]`).click();
      await page.locator("#evidence-modal").waitFor();
      await page.locator(".detail-close").click();
      await page.getByRole("button", { name: "重新加载星图", exact: true }).click();
      const path = page.locator(".constellation-meridian").first();
      await path.waitFor({ state: "attached" });
      await page.mouse.move(10, 10);
      const initial = await path.getAttribute("d");
      await page.waitForFunction(value => document.querySelector(".constellation-meridian")?.getAttribute("d") !== value, initial);
      assert.equal(await page.locator("#execution").getAttribute("data-identity"), "retained");
      await page.locator(".task-hero-size").click();
      await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
      await path.evaluate(node => { node.setAttribute = () => { throw new Error("Injected enlarged draw failure"); }; });
      await page.locator(".task-header-unavailable").waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
      assert.deepEqual(await page.locator("#execution").boundingBox(), beforeFailure, "enlarged failure does not retain an oversized fallback when returning to normal");
      await page.getByRole("button", { name: "重新加载星图", exact: true }).click();
      await path.waitFor({ state: "attached" });
      assert.equal(await page.locator("#execution").getAttribute("data-identity"), "retained");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps task navigation and details usable when the separately loaded scene cannot be fetched", async () => {
    let intercepted = 0;
    const f = await fixture(false, "reduce", true, async page => {
      await page.route("**/assets/ProjectConstellation-*.js", route => { intercepted++; return route.abort(); });
    });
    try {
      const { page, service } = f;
      await page.locator(".task-header-unavailable").waitFor();
      assert.ok(intercepted > 0);
      assert.equal(await page.getByText("页面未能正常载入", { exact: true }).count(), 0);
      const task = (await service.board()).candidates[0]!;
      await page.locator(".project-switcher-trigger").click();
      await page.locator(`.project-switcher-item[data-project-id="${task.projectId}"]`).click();
      await page.locator(`[data-task-id="${task.id}"] [data-task-open]`).click();
      await page.locator("#evidence-modal").waitFor();
      await page.locator(".detail-close").click();
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      assert.equal(await page.locator(".task-hero-toggle").getAttribute("aria-expanded"), "false");
      await page.unroute("**/assets/ProjectConstellation-*.js");
      await expandHero(page);
      await page.getByRole("button", { name: "重新加载星图", exact: true }).click();
      await page.locator(".project-constellation").waitFor();
    } finally { await f.close(); }
  });

  it("loads only on first expansion and keeps the mounted scene through folds, navigation and refresh", async () => {
    let requests = 0;
    const f = await fixture(false, "reduce", false, async page => {
      page.on("request", request => { if (/\/assets\/ProjectConstellation-[^/]+\.js$/.test(request.url())) requests++; });
    });
    try {
      const { page } = f;
      assert.equal(requests, 0);
      assert.equal(await page.locator(".project-constellation").count(), 0);
      await page.locator("#refresh").click();
      assert.equal(requests, 0, "refresh while folded does not load scene assets");
      await expandHero(page);
      assert.equal(requests, 1);
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      const node = page.locator(".project-constellation"), path = page.locator(".constellation-meridian").first();
      await node.evaluate(element => { (element as HTMLElement).dataset.instance = "original"; });
      const angle = await path.getAttribute("d");
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      await page.locator("#refresh").click();
      await expandHero(page);
      assert.equal(requests, 1);
      assert.equal(await node.getAttribute("data-instance"), "original");
      assert.equal(await path.getAttribute("d"), angle);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(requests, 1, "a new folded page does not request the scene again");
      assert.equal(await node.count(), 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("recovers a synchronous renderer error and ignores callbacks from the disposed attempt", async () => {
    const f = await fixture(false, "reduce", true, async page => {
      await page.route("**/assets/ProjectConstellation-*.js", route => route.fulfill({ contentType: "text/javascript", body: `
        export function ProjectConstellation(props) {
          if (!window.sceneCanRender) { window.oldSceneError = props.onError; throw new Error("Injected renderer failure"); }
          window.currentSceneError = props.onError;
          return "Recovered renderer";
        }
      ` }));
    });
    try {
      const { page } = f;
      const list = page.locator("#execution");
      await list.evaluate(element => { (element as HTMLElement).dataset.instance = "original"; });
      const bounds = await list.boundingBox();
      const retry = page.getByRole("button", { name: "重新加载星图", exact: true });
      await retry.waitFor();
      await page.evaluate("window.sceneCanRender = true");
      await retry.click();
      await page.getByText("Recovered renderer", { exact: true }).waitFor();
      await page.evaluate("window.oldSceneError()");
      assert.equal(await retry.count(), 0, "the failed instance cannot poison the new renderer");
      await page.evaluate("window.currentSceneError()");
      await retry.waitFor();
      await retry.click();
      await page.getByText("Recovered renderer", { exact: true }).waitFor();
      assert.equal(await list.getAttribute("data-instance"), "original");
      assert.deepEqual(await list.boundingBox(), bounds);
      assert.equal(await page.getByText("页面未能正常载入", { exact: true }).count(), 0);
      assert.ok(f.errors.every(error => error.includes("Injected renderer failure")), f.errors.join("\n"));
    } finally { await f.close(); }
  });

  it("enlarges within host bounds, keeps the scene instance and restores size, focus and scroll on Escape", async () => {
    const f = await fixture(false, "no-preference");
    try {
      const { page, service } = f;
      const project = (await service.board()).projects[0]!;
      for (let index = 0; index < 12; index++) await service.createCandidate({ projectId: project.id, title: `半屏检查 ${index}`, owner: "负责人", linkedTargets: project.targets });
      await page.locator("#refresh").click();
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      const node = page.locator(".project-constellation"), path = page.locator(".constellation-meridian").first();
      await node.evaluate(element => { (element as HTMLElement).dataset.instance = "original"; });
      const angle = await path.getAttribute("d");
      await page.evaluate(() => scrollTo(0, 40));
      const original = await page.locator(".task-hero").boundingBox();
      const size = page.locator(".task-hero-size");
      const frames = await page.evaluate(async () => {
        const root = document.querySelector(".task-hero")!, content = document.querySelector(".task-header-content")!, board = document.querySelector("#execution")!;
        const frames: { height: number; contentHeight: number; gap: number; scroll: number }[] = [];
        document.querySelector<HTMLButtonElement>(".task-hero-size")!.click();
        const start = performance.now();
        do {
          await new Promise<number>(resolve => requestAnimationFrame(resolve));
          const bounds = root.getBoundingClientRect();
          frames.push({ height: bounds.height, contentHeight: content.getBoundingClientRect().height, gap: board.getBoundingClientRect().top - bounds.bottom, scroll: scrollY });
        } while (performance.now() - start < 450);
        return frames;
      });
      assert.ok(new Set(frames.map(frame => Math.round(frame.height))).size > 4, "size changes have intermediate frames");
      for (const frame of frames) {
        assert.ok(Math.abs(frame.height - frame.contentHeight) < 1, "scene content stays inside its host throughout resizing");
        assert.ok(Math.abs(frame.gap - frames[0]!.gap) < 1, "tasks follow the actual animated content without overlap");
        assert.equal(frame.scroll, 40);
      }
      const enlarged = (await page.locator(".task-header-content").boundingBox())!;
      assert.equal(enlarged.height, 500, "host owns half the 1000px viewport");
      assert.equal(await node.getAttribute("data-instance"), "original");
      assert.equal(await path.getAttribute("d"), angle);
      assert.equal(await page.evaluate(() => scrollY), 40);
      assert.equal(await page.locator(".task-header-leading").isVisible(), false);
      await page.keyboard.press("Escape");
      await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
      assert.deepEqual(await page.locator(".task-hero").boundingBox(), original);
      assert.equal(await page.evaluate(() => scrollY), 40);
      assert.equal(await size.evaluate(button => button === document.activeElement), true);
      assert.equal(await page.locator(".task-header-leading").isVisible(), true);
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(() => scrollTo(0, 0));
        await size.click();
        await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
        const content = (await page.locator(".task-header-content").boundingBox())!, scene = (await node.boundingBox())!;
        assert.equal(content.height, 400);
        assert.ok(scene.x >= content.x && scene.x + scene.width <= content.x + content.width + 1);
        assert.ok(scene.y >= content.y && scene.y + scene.height <= content.y + content.height + 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.locator(".task-hero").screenshot({ path: `.artifacts/task-hero/enlarged-${width}.png` });
        await page.keyboard.press("Escape");
        await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
      }
      await size.click();
      await page.getByRole("button", { name: "收起门头", exact: true }).click();
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "false");
      await expandHero(page);
      assert.equal(await node.getAttribute("data-instance"), "original");
      assert.equal(await path.getAttribute("d"), angle);
      await page.evaluate(async () => {
        const button = document.querySelector<HTMLButtonElement>(".task-hero-size")!;
        for (let index = 0; index < 3; index++) {
          button.click();
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        }
      });
      await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
      assert.equal(await page.locator(".task-hero").getAttribute("data-enlarged"), "true");
      await page.keyboard.press("Escape");
      await page.locator(".task-header-content").evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
      assert.equal(await node.getAttribute("data-instance"), "original");
      assert.equal(await path.getAttribute("d"), angle);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("respects reduced motion and inner Escape handlers, then returns from another page folded at normal size", async () => {
    const f = await fixture();
    try {
      const { page } = f;
      const hero = page.locator(".task-hero"), size = page.locator(".task-hero-size");
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      await page.locator(".project-constellation").evaluate(element => { (element as HTMLElement).dataset.instance = "original"; });
      await size.click();
      assert.equal(await page.locator(".task-header-content").evaluate(element => element.getAnimations().length), 0, "reduced-motion sizing is immediate");
      assert.equal((await hero.boundingBox())!.height, 500);
      await page.locator(".project-switcher-trigger").click();
      await page.locator(".project-switcher-menu:popover-open").waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".project-switcher-menu:popover-open").count(), 0);
      assert.equal(await hero.getAttribute("data-enlarged"), "true", "Escape dismisses the open popover first");
      await page.locator("[data-task-open]").first().click();
      await page.locator("#evidence-modal").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("#evidence-modal").waitFor({ state: "hidden" });
      assert.equal(await hero.getAttribute("data-enlarged"), "true", "Escape dismisses the task dialog first");
      await page.locator('.platform-sidebar a[href="#settings"]').click();
      await page.locator('.platform-sidebar a[href="#tasks"]').click();
      assert.equal(await hero.getAttribute("data-enlarged"), "false");
      assert.equal(await hero.getAttribute("data-collapsed"), "true");
      await expandHero(page);
      assert.equal(await page.locator(".project-constellation").getAttribute("data-instance"), "original");
      assert.equal(await page.getByRole("button", { name: "开启星图旋转" }).count(), 1);
      assert.equal(await page.locator(".task-header-leading").isVisible(), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("uses configured projects and live task counts; exploring a node selects its existing workspace", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      const board = await service.board();
      assert.equal(await page.locator(".signal-map").count(), 0);
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), "全部任务");
      assert.equal(await page.locator('.project-switcher-item[aria-pressed="true"]').getAttribute("data-project-id"), "__all_projects__");
      assert.equal(await page.locator(".constellation-inspector, .constellation-heading, .hero-footer").count(), 0);
      assert.equal(await page.locator(".task-card").count(), board.candidates.length);
      assert.equal(await page.locator(".constellation-all-node").count(), 1);
      assert.equal(await page.locator(".constellation-sun").count(), 1);
      assert.equal(await page.locator(".constellation-galaxy-arm").count(), 2);
      assert.equal(await page.locator(".constellation-node").count(), board.projects.length);
      assert.equal(await page.locator(".constellation-satellite").count(), board.candidates.length);
      const destination = board.projects[1]!;
      const node = page.locator(`[data-constellation-project="${destination.id}"]`);
      const center = (await node.boundingBox())!;
      await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
      assert.equal(await node.getAttribute("title"), destination.name);
      assert.match(await node.getAttribute("aria-label") ?? "", /1 项任务/);
      await node.click();
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), destination.name);
      assert.equal(await node.getAttribute("aria-pressed"), "true");
      await service.createCandidate({ projectId: destination.id, title: "新加入的任务", owner: "负责人", linkedTargets: destination.targets });
      await page.locator("#refresh").click();
      await page.waitForFunction(id => document.querySelector(`[data-constellation-project="${id}"]`)?.getAttribute("aria-label")?.includes("2 项任务"), destination.id);
      assert.equal(await page.locator(".constellation-satellite").count(), 3);
      await page.locator(".constellation-all-node").click();
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), "全部任务");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("separates dragging from selection, supports keyboard rotation, and pauses when hidden", async () => {
    const f = await fixture();
    try {
      const { page } = f;
      const scene = page.locator(".constellation-scene");
      const path = page.locator(".constellation-meridian").first();
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      await page.getByRole("button", { name: "重置星图视角" }).click();
      const initial = await path.getAttribute("d");
      const selected = await page.locator(".constellation-all-node[aria-pressed=true]").count();
      assert.equal(await page.getByRole("button", { name: "开启星图旋转" }).count(), 1, "manual pause keeps the view still for inspection");
      const box = (await scene.boundingBox())!;
      await page.mouse.move(box.x + 15, box.y + 15);
      await page.mouse.down();
      await page.mouse.move(box.x + 75, box.y + 40, { steps: 8 });
      await page.mouse.up();
      assert.notEqual(await path.getAttribute("d"), initial);
      assert.equal(await page.locator(".constellation-all-node[aria-pressed=true]").count(), selected);
      await page.getByRole("button", { name: "重置星图视角" }).click();
      assert.equal(await path.getAttribute("d"), initial);
      await scene.focus();
      await scene.press("ArrowRight");
      assert.notEqual(await path.getAttribute("d"), initial);
      await scene.press("Home");
      assert.equal(await path.getAttribute("d"), initial);
      await page.getByRole("button", { name: "开启星图旋转" }).click();
      await page.waitForFunction(start => document.querySelector(".constellation-meridian")?.getAttribute("d") !== start, initial);
      assert.equal(await page.getByRole("button", { name: "暂停星图旋转" }).evaluate(button => button === document.activeElement), true, "play works while the pointer and keyboard focus remain on its button");
      await page.evaluate(() => { location.hash = "settings"; });
      await page.locator(".project-constellation").waitFor({ state: "hidden" });
      await page.waitForTimeout(150);
      const hidden = await path.getAttribute("d");
      await page.waitForTimeout(150);
      assert.equal(await path.getAttribute("d"), hidden, "hidden workspaces should not animate");
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("autoplays and resumes after inspection, dragging, reset and returning to the workspace", async () => {
    const f = await fixture(false, "no-preference");
    try {
      const { page } = f;
      const path = page.locator(".constellation-meridian").first();
      const moving = async () => {
        const start = await path.getAttribute("d");
        await page.waitForFunction(value => document.querySelector(".constellation-meridian")?.getAttribute("d") !== value, start);
      };
      const stopped = async () => {
        await page.waitForTimeout(100);
        const start = await path.getAttribute("d");
        await page.waitForTimeout(150);
        assert.equal(await path.getAttribute("d"), start);
      };
      await moving();
      await page.locator(".constellation-controls").hover();
      await moving();
      const node = page.locator(".constellation-node").first();
      const center = (await node.boundingBox())!;
      await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
      await node.click();
      await stopped();
      await page.mouse.move(10, 10);
      assert.equal(await node.evaluate(element => element === document.activeElement), true);
      await moving();
      const scene = page.locator(".constellation-scene");
      const box = (await scene.boundingBox())!;
      await page.mouse.move(box.x + 15, box.y + 15);
      await moving();
      await page.mouse.down();
      await page.mouse.move(box.x + 75, box.y + 40, { steps: 8 });
      await page.mouse.up();
      await moving();
      await page.mouse.move(10, 10);
      await moving();
      await page.getByRole("button", { name: "重置星图视角" }).click();
      await moving();
      await page.keyboard.press("Tab");
      assert.equal(await page.locator(".task-hero-size").evaluate(element => element === document.activeElement), true);
      await page.keyboard.press("Tab");
      assert.equal(await page.locator(".task-hero-toggle").evaluate(element => element === document.activeElement), true);
      await page.keyboard.press("Tab");
      assert.equal(await scene.evaluate(element => element === document.activeElement), true);
      await stopped();
      await scene.press("ArrowRight");
      await stopped();
      await page.locator("#refresh").focus();
      await moving();
      await page.evaluate(() => { location.hash = "settings"; });
      await page.locator(".project-constellation").waitFor({ state: "hidden" });
      await stopped();
      await page.evaluate(() => { location.hash = "tasks"; });
      await expandHero(page);
      await page.locator(".project-constellation").waitFor({ state: "visible" });
      await moving();
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("autoplays after manual expansion, including reduced-motion environments, and keeps manual pause until reload", async () => {
    const f = await fixture(false, "no-preference");
    try {
      const { page } = f;
      const path = page.locator(".constellation-meridian").first();
      for (const reducedMotion of ["reduce", "no-preference"] as const) {
        await page.emulateMedia({ reducedMotion });
        await page.reload({ waitUntil: "networkidle" });
        await expandHero(page);
        assert.equal(await page.getByRole("button", { name: "暂停星图旋转" }).count(), 1);
        const start = await path.getAttribute("d");
        await page.waitForFunction(value => document.querySelector(".constellation-meridian")?.getAttribute("d") !== value, start);
      }
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      const paused = await path.getAttribute("d");
      await page.waitForTimeout(150);
      assert.equal(await path.getAttribute("d"), paused);
      await page.getByRole("button", { name: "重置星图视角" }).click();
      const reset = await path.getAttribute("d");
      await page.mouse.move(10, 10);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForTimeout(150);
      assert.equal(await path.getAttribute("d"), reset, "reset and preference changes must not override an explicit pause within the session");
      await page.reload({ waitUntil: "networkidle" });
      await expandHero(page);
      assert.equal(await page.getByRole("button", { name: "暂停星图旋转" }).count(), 1, "reloading starts automatic playback again");
      const reloaded = await path.getAttribute("d");
      await page.waitForFunction(value => document.querySelector(".constellation-meridian")?.getAttribute("d") !== value, reloaded);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("updates on consecutive animation frames and keeps projected nodes aligned after resize", async () => {
    const f = await fixture(false, "no-preference");
    try {
      const { page } = f;
      await page.mouse.move(10, 10);
      const updates = await page.evaluate(async () => {
        const path = document.querySelector(".constellation-meridian")!;
        let previous = path.getAttribute("d"), changed = 0;
        const count = 45;
        for (let index = 0; index < count; index++) {
          await new Promise<number>(resolve => requestAnimationFrame(resolve));
          const next = path.getAttribute("d");
          if (previous !== next) changed++;
          previous = next;
        }
        return { changed, count };
      });
      assert.ok(updates.changed >= updates.count * .9, "rotation must not skip alternate display frames");
      await page.getByRole("button", { name: "暂停星图旋转" }).click();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForFunction(() => {
          const scene = document.querySelector(".constellation-scene")!.getBoundingClientRect();
          const node = document.querySelector(".constellation-node")!.getBoundingClientRect();
          const line = document.querySelector(".constellation-link")!;
          return Math.abs(node.x + node.width / 2 - scene.x - Number(line.getAttribute("x2")) / 320 * scene.width) < 1;
        });
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("replaces the directory with a dismissible project picker and preserves saved sorting", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      const before = (await service.board()).projects;
      assert.equal(await page.locator(".project-directory").count(), 0);
      assert.equal(await page.locator(".threads-head").count(), 0, "workspace starts with the useful project controls");
      assert.equal(await page.locator("#project-workspace-meta, .platform-filter-label").count(), 0);
      const workspace = (await page.locator(".project-workspace").boundingBox())!;
      const board = (await page.locator(".project-board").boundingBox())!;
      assert.equal(workspace.width, board.width, "tasks use the space released by the directory");
      assert.equal(workspace.height, board.height, "the removed directory must not leave a fixed-height white strip below the cards");
      const trigger = page.locator(".project-switcher-trigger");
      await trigger.click();
      const picker = page.getByRole("dialog", { name: "切换项目", exact: true });
      assert.equal(await picker.isVisible(), true);
      const first = picker.locator(`[data-project-id="${before[0]!.id}"]`);
      await first.focus();
      const saved = page.waitForResponse(response => response.url().endsWith("/projects/order") && response.request().method() === "PATCH");
      await first.press("Alt+ArrowDown");
      assert.equal((await saved).status(), 200);
      await page.waitForFunction(id => document.querySelector(".project-switcher-item[data-project-drag]")?.getAttribute("data-project-id") === id, before[1]!.id);
      assert.equal((await service.board()).projects[0]!.id, before[1]!.id);
      await page.waitForFunction(() => document.querySelector(".project-switcher-list")?.getAttribute("aria-busy") === "false");
      const dragged = page.waitForResponse(response => response.url().endsWith("/projects/order") && response.request().method() === "PATCH");
      await picker.locator(`[data-project-id="${before[1]!.id}"]`).dragTo(first);
      assert.equal((await dragged).status(), 200);
      await page.waitForFunction(id => document.querySelector(".project-switcher-item[data-project-drag]")?.getAttribute("data-project-id") === id, before[0]!.id);
      await page.keyboard.press("Escape");
      assert.equal(await picker.isVisible(), false);
      await trigger.click();
      const destination = before.at(-1)!;
      await picker.locator(`[data-project-id="${destination.id}"]`).click();
      assert.equal(await picker.isVisible(), false);
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), destination.name);
      assert.equal(await page.locator(`[data-constellation-project="${destination.id}"]`).getAttribute("aria-pressed"), "true");
      await trigger.click();
      await picker.locator('[data-project-id="__all_projects__"]').click();
      assert.equal(await page.locator("#project-workspace-title button > span:not([aria-hidden])").innerText(), "全部任务");
      assert.equal(await page.locator('.project-switcher-item[aria-pressed="true"]').getAttribute("data-project-id"), "__all_projects__");
      await page.reload({ waitUntil: "networkidle" });
      await expandHero(page);
      await trigger.click();
      assert.equal(await picker.locator(`[data-project-id="${before[0]!.id}"]`).getAttribute("data-project-id"), before[0]!.id);
      await page.locator(".hero-copy h1").click();
      assert.equal(await picker.isVisible(), false);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("keeps empty installations empty and fits narrow screens", async () => {
    const f = await fixture(true);
    try {
      const { page } = f;
      assert.equal(await page.locator(".constellation-node").count(), 0);
      assert.equal(await page.locator(".constellation-empty").innerText(), "等待第一个项目");
      assert.equal(await page.getByRole("button", { name: "开启星图旋转" }).isDisabled(), true);
      for (const width of [1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        const panel = (await page.locator(".project-constellation").boundingBox())!;
        const scene = (await page.locator(".constellation-scene").boundingBox())!;
        assert.ok(scene.x >= panel.x && scene.x + scene.width <= panel.x + panel.width + 1, `scene stays inside panel at ${width}px`);
        assert.ok(Math.abs(scene.x + scene.width / 2 - panel.x - panel.width / 2) <= 1, `scene stays centered at ${width}px`);
        assert.ok(panel.x >= 0 && panel.x + panel.width <= width, `panel fits at ${width}px`);
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });

  it("uses the hero for attention only when tasks are blocked and restores the evidence message after resolution", async () => {
    const f = await fixture();
    try {
      const { page, service } = f;
      assert.match(await page.locator(".hero-copy h1").innerText(), /每个版本/);
      assert.equal(await page.locator(".queue").count(), 0);
      const project = (await service.board()).projects[0]!;
      const ids: string[] = [];
      for (let index = 0; index < 5; index++) {
        const task = await service.createCandidate({ projectId: project.id, title: `待处理任务 ${index + 1}`, owner: "负责人", linkedTargets: project.targets, priority: index === 4 ? "P0" : "P1" });
        await prepareTaskStage(service, task.id, { progress: "test-running", progressStatus: "blocked", blockers: ["连接异常需要复核"] });
        ids.push(task.id);
      }
      await page.locator("#refresh").click();
      await page.locator(".hero-attention").waitFor();
      assert.equal(await page.locator(".hero-copy h1").innerText(), "注意事项");
      assert.equal(await page.locator(".attention-task").count(), 3);
      assert.equal(await page.locator(".attention-task").first().getAttribute("data-attention-task"), ids[4]);
      await page.getByRole("button", { name: "下一页注意事项" }).click();
      assert.equal(await page.locator(".attention-task").count(), 2);
      await page.locator(".attention-task").first().click();
      await page.locator("#evidence-modal").waitFor({ state: "visible" });
      await page.locator("#close-evidence").click();
      for (const id of ids.slice(0, 4)) await updatePlatformStatuses(service, id, { progressStatus: "in-progress", blockers: [] });
      await page.locator("#refresh").click();
      await page.waitForFunction(() => document.querySelectorAll(".attention-task").length === 1);
      assert.equal(await page.locator(".attention-pager").count(), 0, "shrinking queues clamp the page without hiding remaining tasks");
      await updatePlatformStatuses(service, ids[4]!, { progressStatus: "in-progress", blockers: [] });
      await page.locator("#refresh").click();
      await page.locator(".hero-attention").waitFor({ state: "detached" });
      assert.match(await page.locator(".hero-copy h1").innerText(), /每个版本/);
      assert.deepEqual(f.errors, []);
    } finally { await f.close(); }
  });
});
