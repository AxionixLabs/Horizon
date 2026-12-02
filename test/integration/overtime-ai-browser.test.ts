import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { overtimeFixture } from "../helpers/overtime-fixture.js";
import { draftModelResult, seedPersonalActivity } from "../helpers/overtime-ai-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
const options = { skip: !executablePath, timeout: 45000 };
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function open(page: Page, f: Awaited<ReturnType<typeof overtimeFixture>>) {
  page.setDefaultTimeout(8000);
  await page.context().addCookies([{ name: "overtime_session", value: f.cookies.member!.split("=")[1]!, url: f.base }]);
  await page.goto(`${f.base}/management#overtime`); await page.locator('.ledger[aria-busy="false"]').waitFor();
  await page.getByRole("button", { name: "填写记录", exact: true }).click(); await page.locator("#entry-date").fill("2026-12-01");
}
const generate = (page: Page) => page.getByRole("button", { name: "AI 起草", exact: true }).click();
const completed = (page: Page) => page.locator('.draft-assistant[data-phase="success"]').waitFor();
const frames = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
async function geometry(page: Page) {
  return page.evaluate(() => [".record-dialog", ".draft-toolbar", "#entry-content", "#entry-outcome", ".drawer-footer", ".draft-generate"].map(selector => {
    const rect = document.querySelector(selector)!.getBoundingClientRect(); return { selector, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
}

it("fills only blank fields, locks only its targets, and preserves manual edits, geometry and explicit saving", options, async () => {
  const gate = deferred(); let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; await gate.promise; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message)); await open(page, f);
    await page.locator("#entry-content").fill("本人手填内容"); const before = await geometry(page);
    await generate(page);
    assert.equal(await page.locator("#entry-date").isDisabled(), true);
    assert.equal(await page.locator("#entry-outcome").getAttribute("readonly"), "");
    assert.equal(await page.locator("#entry-content").isEditable(), true);
    assert.equal(await page.locator("#save-record").isDisabled(), true);
    assert.deepEqual(await geometry(page), before);
    await page.locator("#entry-content").fill("生成期间继续手填"); gate.resolve(); await completed(page);
    assert.equal(await page.locator("#entry-content").inputValue(), "生成期间继续手填");
    assert.equal(await page.locator("#entry-outcome").inputValue(), "具体产物待本人补充");
    assert.equal(await page.locator("#entry-date").isEnabled(), true);
    assert.equal(await page.locator(".draft-generate").isDisabled(), true);
    assert.deepEqual(await geometry(page), before);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "entry-content");
    assert.equal((await f.repository.list(2026)).length, 0);
    await page.getByRole("button", { name: "参考记录", exact: true }).click();
    await page.locator('.draft-source-shell[data-open="true"]').waitFor(); assert.match(await page.locator(".draft-source-panel").innerText(), /登录流程验证/);
    await page.getByRole("button", { name: "参考记录", exact: true }).click();
    await page.locator("#entry-outcome").fill(""); await generate(page); await completed(page);
    assert.equal(calls, 2); assert.equal(await page.locator("#entry-content").inputValue(), "生成期间继续手填");
    await page.getByRole("button", { name: "2 小时", exact: true }).click(); await page.locator("#save-record").click();
    await page.locator("#overtime-record").waitFor({ state: "detached" });
    assert.equal((await f.repository.list(2026)).length, 1); assert.deepEqual(errors, []);
  } finally { gate.resolve(); await browser.close(); await f.close(); }
});

it("recovers a lost submission response without another model call and resets references for another date", options, async () => {
  let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id); const page = await browser.newPage(); await open(page, f);
    const keys: string[] = []; let lose = true;
    await page.route("**/api/v1/overtime/ai/drafts", async route => {
      keys.push((route.request().postDataJSON() as { requestId: string }).requestId);
      if (lose) { lose = false; await route.fetch(); await route.abort("failed"); } else await route.continue();
    });
    await generate(page); await page.locator('.draft-feedback[role="alert"]').waitFor();
    assert.equal(await page.locator("#entry-outcome").isEditable(), true);
    await generate(page); await completed(page);
    assert.equal(calls, 1); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
    await page.locator("#entry-date").fill("2026-12-02"); await page.locator("#entry-outcome").fill("");
    assert.equal(await page.locator(".draft-source-shell").getAttribute("aria-hidden"), "true");
    await generate(page); await page.getByRole("alert").filter({ hasText: "当天没有" }).waitFor();
    assert.match(await page.locator("#entry-content").inputValue(), /80%/); assert.equal(await page.locator("#entry-outcome").inputValue(), ""); assert.equal(calls, 1);
  } finally { await browser.close(); await f.close(); }
});

it("cancels immediately even before a POST returns and never fills late results into another date", options, async () => {
  const held = deferred(), entered = deferred(), delivered = deferred();
  const f = await overtimeFixture({ enabled: true, model: async request => draftModelResult(request) });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id); const page = await browser.newPage(); await open(page, f);
    await page.route("**/api/v1/overtime/ai/drafts", async route => {
      const response = await route.fetch(); entered.resolve(); await held.promise;
      await route.fulfill({ response }).catch(() => undefined); delivered.resolve();
    }, { times: 1 });
    await generate(page); await entered.promise;
    await page.getByRole("button", { name: "取消起草", exact: true }).click();
    assert.equal(await page.locator("#entry-date").isEnabled(), true); assert.equal(await page.locator("#entry-content").isEditable(), true);
    await page.locator("#entry-date").fill("2026-12-02"); await page.locator("#entry-content").fill("取消后的本人内容");
    held.resolve(); await delivered.promise; await frames(page);
    assert.equal(await page.locator("#entry-content").inputValue(), "取消后的本人内容"); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
    await generate(page); await page.getByRole("alert").filter({ hasText: "当天没有" }).waitFor();
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { held.resolve(); await browser.close(); await f.close(); }
});

it("cancels an accepted run, unlocks immediately and permits a fresh generation without stale overwrites", options, async () => {
  const gate = deferred(), entered = deferred(); let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; if (calls === 1) { entered.resolve(); await gate.promise; } return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id); const page = await browser.newPage(); await open(page, f);
    await generate(page); await entered.promise;
    const cancellation = page.waitForResponse(response => response.url().endsWith("/cancel") && response.request().method() === "POST");
    await page.getByRole("button", { name: "取消起草", exact: true }).click();
    assert.equal(await page.locator("#entry-content").isEditable(), true); assert.equal(await page.locator("#entry-date").isEnabled(), true);
    assert.equal((await cancellation).ok(), true);
    await page.locator("#entry-content").fill("取消后保留"); gate.resolve();
    await generate(page); await completed(page); assert.equal(calls, 2);
    assert.equal(await page.locator("#entry-content").inputValue(), "取消后保留"); assert.equal(await page.locator("#entry-outcome").inputValue(), "具体产物待本人补充");
  } finally { gate.resolve(); await browser.close(); await f.close(); }
});

it("revalidates sources just before filling and preserves text if the task has been reassigned", options, async () => {
  const held = deferred(), entered = deferred();
  const f = await overtimeFixture({ enabled: true, model: async request => draftModelResult(request) });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const own = await seedPersonalActivity(f.tasks, f.users.member!.id), other = await seedPersonalActivity(f.tasks, f.users.second!.id);
    const page = await browser.newPage(); await open(page, f); await page.locator("#entry-content").fill("自己的手填内容");
    // Hold the explicit post-success validation, not model execution or the first polling response.
    await page.route("**/api/v1/overtime/ai/drafts", async route => {
      const response = await route.fetch(); const first = await response.json() as { id: string };
      let value: { status: string };
      do { const result = await f.call(`/api/v1/overtime/ai/drafts/${first.id}`, "member"); value = await result.json() as { status: string }; if (["queued", "generating"].includes(value.status)) await new Promise(resolve => setTimeout(resolve, 10)); } while (["queued", "generating"].includes(value.status));
      await route.fulfill({ response, json: value });
    }, { times: 1 });
    await page.route("**/api/v1/overtime/ai/drafts/*", async route => { entered.resolve(); await held.promise; await route.continue(); }, { times: 1 });
    await generate(page); await entered.promise;
    await f.tasks.saveCandidate({ ...own.task, assignees: { ownerId: other.person.id, supportIds: [], relatedIds: [own.person.id] } });
    held.resolve(); await page.getByRole("alert").filter({ hasText: "任务内容或人员归属已变化" }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), "自己的手填内容"); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
    assert.equal(await page.locator("#entry-date").isEnabled(), true); assert.equal((await f.repository.list(2026)).length, 0);
  } finally { held.resolve(); await browser.close(); await f.close(); }
});

it("blocks generation and saving when another tab has switched the signed-in account", options, async () => {
  let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id); await seedPersonalActivity(f.tasks, f.users.second!.id);
    const page = await browser.newPage(); await open(page, f);
    await page.context().addCookies([{ name: "overtime_session", value: f.cookies.second!.split("=")[1]!, url: f.base }]);
    await generate(page); await page.getByRole("alert").filter({ hasText: "登录账号已变化" }).waitFor(); assert.equal(calls, 0);
    await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await open(page, f); await generate(page); await completed(page);
    await page.getByRole("button", { name: "2 小时", exact: true }).click();
    await page.context().addCookies([{ name: "overtime_session", value: f.cookies.second!.split("=")[1]!, url: f.base }]);
    await page.locator("#save-record").click(); await page.getByRole("alert").filter({ hasText: "登录账号已变化" }).waitFor();
    assert.equal((await f.repository.list(2026)).length, 0); assert.match(await page.locator("#entry-content").inputValue(), /80%/);
  } finally { await browser.close(); await f.close(); }
});

it("drops pending results on discard confirmation, closing and reopening the editor", options, async () => {
  const held = deferred(), entered = deferred(), delivered = deferred();
  const f = await overtimeFixture({ enabled: true, model: async request => draftModelResult(request) });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id); const page = await browser.newPage(); await open(page, f);
    await page.locator("#entry-content").fill("尚未保存的手填内容");
    await page.route("**/api/v1/overtime/ai/drafts/*", async route => { const response = await route.fetch(); entered.resolve(); await held.promise; await route.fulfill({ response }).catch(() => undefined); delivered.resolve(); }, { times: 1 });
    await generate(page); await entered.promise;
    await page.locator("#cancel-record").click(); await page.getByRole("button", { name: "继续填写", exact: true }).waitFor();
    held.resolve(); await delivered.promise; await frames(page);
    assert.equal(await page.locator("#entry-content").inputValue(), "尚未保存的手填内容"); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
    await page.getByRole("button", { name: "继续填写", exact: true }).click();
    assert.equal(await page.locator("#entry-outcome").isEditable(), true);
    await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    assert.equal(await page.locator("#entry-content").inputValue(), ""); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
  } finally { held.resolve(); await browser.close(); await f.close(); }
});

it("uses smooth in-place motion without moving fields or focus, and honors reduced motion", options, async () => {
  const gate = deferred();
  const f = await overtimeFixture({ enabled: true, model: async request => { await gate.promise; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" }); await open(page, f);
    // Let the drawer's own entrance settle before measuring the AI interaction.
    await page.locator(".record-dialog").evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
    const before = await geometry(page); await generate(page);
    assert.equal(await page.locator(".draft-status-mark i").first().evaluate(node => getComputedStyle(node).animationName), "draft-working-wave");
    await page.locator('input[aria-label="开始时间"]').focus();
    const sampling = page.evaluate(async () => {
      const selectors = ["#entry-content", "#entry-outcome", ".drawer-footer"], values: number[][] = [];
      const start = performance.now(); while (performance.now() - start < 1800) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        values.push(selectors.map(selector => document.querySelector(selector)!.getBoundingClientRect().y));
      } return values;
    });
    gate.resolve(); await completed(page); const samples = await sampling;
    assert(samples.length > 8); assert(samples.every(sample => sample.every((y, index) => Math.abs(y - samples[0]![index]!) < 1)));
    assert.deepEqual(await geometry(page), before);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "开始时间");
    assert.equal(await page.locator(".draft-field-arrival").first().evaluate(node => getComputedStyle(node).animationDuration), "0.6s");
    assert.equal(await page.locator(".draft-status-mark i").count(), 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await page.locator(".draft-field-arrival").first().evaluate(node => getComputedStyle(node).animationName), "none");
    assert.equal(await page.locator(".draft-source-shell").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { gate.resolve(); await browser.close(); await f.close(); }
});

it("contains long text in the inputs and preserves the layout in four themes and narrow viewports", options, async () => {
  const text = '<img src=x onerror="window.__aiInjected=true">工作记录'.repeat(30);
  const f = await overtimeFixture({ enabled: true, model: async request => {
    const result = draftModelResult(request), value = JSON.parse(result.text); value.content = { content: text, outcome: text }; return { ...result, text: JSON.stringify(value) };
  } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); await open(page, f);
    await generate(page); await completed(page);
    assert.equal(await page.locator("#entry-content").inputValue(), text);
    assert.equal(await page.locator(".record-notes img").count(), 0); assert.equal(await page.evaluate(() => "__aiInjected" in window), false);
    await mkdir(".artifacts/overtime-ai", { recursive: true });
    for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ path: `.artifacts/overtime-ai/autofill-${theme}.png` });
    }
    for (const width of [1080, 768, 390]) {
      await page.setViewportSize({ width, height: 820 }); await frames(page);
      const box = (await page.locator(".record-dialog").boundingBox())!;
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 821, JSON.stringify({ width, box }));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.equal(await page.locator(".drawer-scroll").evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
      const size = await page.locator("#entry-content").evaluate(node => ({ height: node.clientHeight, content: node.scrollHeight, width: node.clientWidth, contentWidth: node.scrollWidth }));
      assert(size.height <= 240 && size.content > size.height && size.contentWidth <= size.width + 1);
      await page.screenshot({ path: `.artifacts/overtime-ai/autofill-${width}.png` });
    }
    await page.getByRole("button", { name: "参考记录", exact: true }).click(); await page.locator('.draft-source-shell[data-open="true"]').waitFor();
    assert.equal(await page.locator(".drawer-scroll").evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { await browser.close(); await f.close(); }
});

it("revalidates references before reopening them without overwriting already-filled text", options, async () => {
  const f = await overtimeFixture({ enabled: true, model: async request => draftModelResult(request) });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const own = await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage(); await open(page, f); await generate(page); await completed(page);
    await f.tasks.saveCandidate({ ...own.task, assignees: { ownerId: "", supportIds: [], relatedIds: [] } });
    await page.getByRole("button", { name: "参考记录", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "任务内容或人员归属已变化" }).waitFor();
    assert.equal(await page.locator(".draft-source-shell").getAttribute("aria-hidden"), "true");
    assert.match(await page.locator("#entry-content").inputValue(), /80%/);
  } finally { await browser.close(); await f.close(); }
});

it("detaches late results when closing, navigating away or changing account during generation", options, async () => {
  const f = await overtimeFixture({ enabled: true, model: async request => draftModelResult(request) });
  const browser = await chromium.launch({ headless: true, executablePath }); let release = () => {};
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ reducedMotion: "reduce" });
    for (const action of ["close", "navigate", "account"] as const) {
      await page.goto("about:blank"); await open(page, f);
      const held = deferred(), entered = deferred(), delivered = deferred(); release = held.resolve;
      await page.route("**/api/v1/overtime/ai/drafts/*", async route => {
        entered.resolve(); await held.promise; await route.continue().catch(() => undefined); delivered.resolve();
      }, { times: 1 });
      await generate(page); await entered.promise;
      if (action === "account") {
        await page.context().addCookies([{ name: "overtime_session", value: f.cookies.second!.split("=")[1]!, url: f.base }]);
      } else if (action === "close") {
        await page.getByRole("button", { name: "关闭记录", exact: true }).click();
        await page.getByRole("button", { name: "填写记录", exact: true }).click();
      } else {
        await page.evaluate(() => { location.hash = "testing"; });
        await page.locator(".record-dialog").waitFor({ state: "detached" });
        await page.evaluate(() => { location.hash = "overtime"; });
        await page.locator("#entry-content").waitFor();
      }
      held.resolve(); await delivered.promise;
      if (action === "account") await page.getByRole("alert").filter({ hasText: "登录账号已变化" }).waitFor();
      await frames(page);
      assert.equal(await page.locator("#entry-content").inputValue(), "", action);
      assert.equal(await page.locator("#entry-outcome").inputValue(), "", action);
      assert.equal(await page.locator("#entry-content").isEditable(), true, action);
      assert.equal(await page.locator("#entry-date").isEnabled(), true, action);
    }
  } finally { release(); await browser.close(); await f.close(); }
});
