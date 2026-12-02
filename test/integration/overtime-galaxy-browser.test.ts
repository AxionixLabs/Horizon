import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { overtimeFixture } from "../helpers/overtime-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
const planetSelector = '[data-scene="web"] [data-node="module:overtime"]';
const bundle = /\/OvertimePage-[^/]+\.js/;
async function open(browser: Browser, f: Awaited<ReturnType<typeof overtimeFixture>>, user: string, mobile = false) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, reducedMotion: "reduce", hasTouch: mobile, isMobile: mobile });
  await context.addCookies([{ name: "overtime_session", value: f.cookies[user]!.slice("overtime_session=".length), url: f.base }]);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  return page;
}

it("places overtime before assets and keeps its Web planet discoverable through grant and revocation", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const service = new ReleaseTestingService(f.tasks);
    for (const name of ["Web 一", "Web 二", "Web 三"]) await service.createProject({ name, business: "web", owner: "QA" });
    const page = await open(browser, f, "locked"), requests: string[] = [];
    page.on("request", request => requests.push(request.url()));
    await page.goto(`${f.base}/management#tasks`);
    const menu = await page.locator(".platform-sidebar a").evaluateAll(links => links.map(link => link.getAttribute("href")));
    assert.equal(menu.indexOf("#overtime"), menu.indexOf("#assets") - 1);
    assert.equal(await page.getByRole("link", { name: "加班清单", exact: true }).getAttribute("aria-disabled"), "true");
    await page.getByRole("button", { name: "展开门头", exact: true }).click();
    const planet = page.locator(planetSelector); await planet.waitFor();
    assert.equal(await page.locator('[data-scene="web"] .galaxy-planet').first().getAttribute("data-node"), "module:overtime");
    assert.equal(await page.locator('[data-scene="web"] .galaxy-planet').count(), 4);
    assert.match(await planet.getAttribute("aria-label") ?? "", /未授权/);
    const bounds = await page.locator(".task-header-content").boundingBox();
    await planet.click();
    const notice = page.getByRole("dialog", { name: "加班清单 未授权", exact: true }); await notice.waitFor();
    assert.deepEqual(await page.locator(".task-header-content").boundingBox(), bounds);
    await mkdir(".artifacts/overtime-galaxy", { recursive: true });
    await page.screenshot({ path: ".artifacts/overtime-galaxy/denied-desktop.png" });
    await page.keyboard.press("Escape"); await notice.waitFor({ state: "detached" });
    assert(await planet.evaluate(node => node === document.activeElement));
    assert.equal(requests.some(url => bundle.test(url) || /\/api\/v1\/overtime\/(years|records)/.test(url)), false);
    await f.security.updateGroup(f.group.id, { memberIds: [...f.group.memberIds, f.users.locked!.id] });
    await page.reload(); await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await planet.click(); await page.locator('.ledger[aria-busy="false"]').waitFor();
    assert.equal(new URL(page.url()).hash, "#overtime");
    await f.security.updateGroup(f.group.id, { memberIds: f.group.memberIds });
    await page.reload(); await page.getByRole("heading", { name: "加班清单暂不可用", exact: true }).waitFor();
    assert.equal(await page.locator(".ledger").count(), 0);
    const mobile = await open(browser, f, "locked", true);
    await mobile.goto(`${f.base}/management#tasks`); await mobile.getByRole("button", { name: "展开门头", exact: true }).tap();
    await mobile.locator(planetSelector).tap();
    const denied = mobile.getByRole("dialog", { name: "加班清单 未授权", exact: true }); await denied.waitFor();
    const box = await denied.boundingBox(); assert(box && box.x >= 12 && box.x + box.width <= 378 && box.y >= 0 && box.y + box.height <= 844);
    await mobile.screenshot({ path: ".artifacts/overtime-galaxy/denied-mobile.png" });
    await denied.getByRole("button", { name: "返回星图", exact: true }).tap(); await denied.waitFor({ state: "detached" });
    assert.equal(new URL(mobile.url()).hash, "#tasks");
  } finally { await browser.close(); await f.close(); }
});

it("preloads overtime during its authorization animation, cancels safely and preserves a draft when returning through the planet", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  let release = () => {};
  try {
    const page = await open(browser, f, "member"); await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${f.base}/management#tasks`); await page.getByRole("button", { name: "展开门头", exact: true }).click();
    const planet = page.locator(planetSelector); await planet.waitFor();
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requested = () => {};
    const loading = new Promise<void>(resolve => { requested = resolve; });
    await page.route("**/OvertimePage-*.js", async route => { requested(); await gate; await route.continue(); });
    await planet.click(); await loading;
    const pass = page.getByRole("dialog", { name: "加班清单 已授权", exact: true }); await pass.waitFor();
    await planet.evaluate(node => (node as HTMLButtonElement).click()); assert.equal(await pass.count(), 1);
    await page.waitForTimeout(900);
    assert.equal(new URL(page.url()).hash, "#tasks", "animation waits for the page resource");
    await mkdir(".artifacts/overtime-galaxy", { recursive: true });
    await page.screenshot({ path: ".artifacts/overtime-galaxy/authorized-desktop.png" });
    await pass.getByRole("button", { name: "取消", exact: true }).click();
    const loaded = page.waitForResponse(response => bundle.test(response.url())); release(); await loaded;
    await page.waitForTimeout(200); assert.equal(new URL(page.url()).hash, "#tasks", "late preload completion cannot navigate after cancellation");
    await page.evaluate(() => {
      const state = { navigations: 0, fallback: false }; Object.assign(window, { overtimePass: state });
      window.addEventListener("hashchange", () => { if (location.hash === "#overtime") state.navigations++; });
      new MutationObserver(() => { if (document.querySelector("#platform-content")?.textContent?.includes("正在载入加班清单")) state.fallback = true; }).observe(document.body, { childList: true, subtree: true });
    });
    await planet.focus(); const start = Date.now(); await planet.press("Enter"); await pass.waitFor();
    await page.locator('.ledger[aria-busy="false"]').waitFor();
    assert(Date.now() - start >= 600, "normal motion completes the authorization animation");
    assert.deepEqual(await page.evaluate(() => (window as unknown as { overtimePass: unknown }).overtimePass), { navigations: 1, fallback: false });
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    await page.locator("#entry-content").fill("通过星球返回后保留的草稿");
    await page.evaluate(() => { location.hash = "#tasks"; }); await page.locator("#overtime-record").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "展开门头", exact: true }).click(); await planet.click();
    await page.locator("#overtime-record").waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), "通过星球返回后保留的草稿");
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { release(); await browser.close(); await f.close(); }
});

it("keeps a failed overtime preload in the access panel without entering the page", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await open(browser, f, "root");
    await page.goto(`${f.base}/management#tasks`); await page.getByRole("button", { name: "展开门头", exact: true }).click();
    await page.route("**/OvertimePage-*.js", route => route.abort("failed"));
    const planet = page.locator(planetSelector); await planet.click();
    const notice = page.getByRole("dialog", { name: "加班清单 暂时无法进入", exact: true }); await notice.waitFor();
    assert.equal(new URL(page.url()).hash, "#tasks"); assert.equal(await page.locator(".ledger").count(), 0);
    assert(await notice.getByRole("button", { name: "重试", exact: true }).isEnabled());
    await notice.getByRole("button", { name: "返回星图", exact: true }).click(); await notice.waitFor({ state: "detached" });
    assert(await planet.evaluate(node => node === document.activeElement));
    assert.equal(await page.locator(".task-header-unavailable").count(), 0);
  } finally { await browser.close(); await f.close(); }
});
