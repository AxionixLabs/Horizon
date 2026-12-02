import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { overtimeFixture } from "../helpers/overtime-fixture.js";
import { draftModelResult, seedPersonalActivity } from "../helpers/overtime-ai-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function open(page: Page, f: Awaited<ReturnType<typeof overtimeFixture>>) {
  await page.context().addCookies([{ name: "overtime_session", value: f.cookies.member!.split("=")[1]!, url: f.base }]);
  await page.goto(`${f.base}/management#overtime`); await page.locator('.ledger[aria-busy="false"]').waitFor();
  await page.getByRole("button", { name: "填写记录", exact: true }).click(); await page.locator("#entry-date").fill("2026-12-01");
}
it("previews without overwriting input, supports explicit replacement and preserves responsive geometry", { skip: !executablePath, timeout: 60000 }, async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; await gate; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message)); await open(page, f);
    await page.locator("#entry-content").fill("本人手填内容");
    const dialog = await page.getByRole("dialog").boundingBox(), save = await page.locator("#save-record").boundingBox();
    await page.getByRole("button", { name: "AI 起草", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "AI 起草", exact: true }).getAttribute("aria-busy"), "true");
    assert.deepEqual(await page.getByRole("dialog").boundingBox(), dialog); assert.deepEqual(await page.locator("#save-record").boundingBox(), save);
    await page.locator("#entry-content").fill("生成期间继续手填"); release();
    await page.getByRole("button", { name: "只补空白", exact: true }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), "生成期间继续手填"); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
    assert.equal((await f.repository.list(2026)).length, 0);
    await mkdir(".artifacts/overtime-ai", { recursive: true });
    for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ path: `.artifacts/overtime-ai/preview-${theme}.png` });
    }
    await page.getByRole("button", { name: "只补空白", exact: true }).click();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#entry-outcome")?.value === "具体产物待本人补充");
    assert.equal(await page.locator("#entry-content").inputValue(), "生成期间继续手填"); assert.equal(await page.locator("#entry-outcome").inputValue(), "具体产物待本人补充");
    await page.getByRole("button", { name: "AI 起草", exact: true }).click(); assert.equal(calls, 1);
    await page.getByRole("button", { name: "替换两项", exact: true }).click(); assert.equal(await page.locator("#entry-content").inputValue(), "生成期间继续手填");
    await page.getByRole("button", { name: "保留原文", exact: true }).click();
    await page.getByRole("button", { name: "替换两项", exact: true }).click(); await page.getByRole("button", { name: "确认替换", exact: true }).click();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#entry-content")?.value.includes("80%"));
    assert.match(await page.locator("#entry-content").inputValue(), /80%/);
    await page.getByRole("button", { name: "AI 起草", exact: true }).click();
    for (const width of [1080, 768, 390]) {
      await page.setViewportSize({ width, height: 820 });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const box = (await page.getByRole("dialog").boundingBox())!;
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 821, JSON.stringify({ width, box }));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.equal(await page.locator(".drawer-scroll").evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
      await page.screenshot({ path: `.artifacts/overtime-ai/preview-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "收起", exact: true }).click();
    await page.getByRole("button", { name: "2 小时", exact: true }).click(); await page.locator("#save-record").click(); await page.locator("#overtime-record").waitFor({ state: "detached" });
    assert.equal((await f.repository.list(2026)).length, 1); assert.deepEqual(errors, []);
  } finally { release(); await browser.close(); await f.close(); }
});
it("recovers a lost submission response with the same key and discards results after changing date", { skip: !executablePath, timeout: 45000 }, async () => {
  let calls = 0;
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage(); page.setDefaultTimeout(8000); await open(page, f);
    const keys: string[] = []; let lose = true;
    await page.route("**/api/v1/overtime/ai/drafts", async route => {
      keys.push((route.request().postDataJSON() as { requestId: string }).requestId);
      if (lose) { lose = false; await route.fetch(); await route.abort("failed"); } else await route.continue();
    });
    await page.getByRole("button", { name: "AI 起草", exact: true }).click(); await page.locator(".draft-error").waitFor();
    await page.getByRole("button", { name: "AI 起草", exact: true }).click(); await page.getByRole("button", { name: "填入表单", exact: true }).waitFor();
    assert.equal(calls, 1); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
    await page.locator("#entry-date").fill("2026-12-02"); assert.equal(await page.locator(".draft-preview-shell").getAttribute("aria-hidden"), "true");
    await page.getByRole("button", { name: "AI 起草", exact: true }).click(); await page.getByRole("alert").filter({ hasText: "当天没有" }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), ""); assert.equal(calls, 1);
  } finally { await browser.close(); await f.close(); }
});
it("contains long model text as plain text and keeps preview actions usable on a narrow screen", { skip: !executablePath, timeout: 45000 }, async () => {
  const text = '<img src=x onerror="window.__aiInjected=true">工作记录'.repeat(30);
  const f = await overtimeFixture({ enabled: true, model: async request => {
    const result = draftModelResult(request), value = JSON.parse(result.text); value.content = { content: text, outcome: text }; return { ...result, text: JSON.stringify(value) };
  } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 390, height: 820 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000); await open(page, f);
    await page.getByRole("button", { name: "AI 起草", exact: true }).click(); await page.getByRole("button", { name: "填入表单", exact: true }).waitFor();
    assert.equal(await page.locator(".draft-result img").count(), 0); assert.equal(await page.evaluate(() => "__aiInjected" in window), false);
    const size = await page.locator(".draft-result").evaluate(node => ({ height: node.clientHeight, content: node.scrollHeight, width: node.clientWidth, contentWidth: node.scrollWidth }));
    assert(size.height <= 240 && size.content > size.height && size.contentWidth <= size.width + 1);
    await page.getByRole("button", { name: "填入表单", exact: true }).click();
    await page.waitForFunction(value => document.querySelector<HTMLTextAreaElement>("#entry-content")?.value === value, text);
    assert.equal(await page.locator("#entry-content").inputValue(), text);
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { await browser.close(); await f.close(); }
});

it("rechecks ownership before applying and rejects drafts returned for a different signed-in person", { skip: !executablePath, timeout: 45000 }, async () => {
  const f = await overtimeFixture({ enabled: true, model: async request => draftModelResult(request) });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const own = await seedPersonalActivity(f.tasks, f.users.member!.id), other = await seedPersonalActivity(f.tasks, f.users.second!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
    await open(page, f); await page.locator("#entry-content").fill("自己的手填内容");
    await page.getByRole("button", { name: "AI 起草", exact: true }).click(); await page.getByRole("button", { name: "只补空白", exact: true }).waitFor();
    await f.tasks.saveCandidate({ ...own.task, assignees: { ownerId: other.person.id, supportIds: [], relatedIds: [own.person.id] } });
    await page.getByRole("button", { name: "只补空白", exact: true }).click(); await page.getByText("任务内容或人员归属已变化，请重新起草", { exact: true }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), "自己的手填内容"); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
    assert.equal(await page.getByRole("button", { name: "只补空白", exact: true }).count(), 0);
    await page.locator("#overtime-record .drawer-heading .icon-button").click();
    await page.locator("#overtime-record").waitFor({ state: "detached" });
    await open(page, f);
    await page.context().addCookies([{ name: "overtime_session", value: f.cookies.second!.split("=")[1]!, url: f.base }]);
    await page.getByRole("button", { name: "AI 起草", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "当前账号或日期已变化" }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), ""); assert.equal(await page.locator("#entry-outcome").inputValue(), "");
    assert.equal(await page.getByRole("button", { name: "填入表单", exact: true }).count(), 0);
  } finally { await browser.close(); await f.close(); }
});
it("animates the preview lifecycle without moving the dialog footer and honors reduced motion", { skip: !executablePath, timeout: 45000 }, async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await overtimeFixture({ enabled: true, model: async request => { await gate; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" }); page.setDefaultTimeout(8000); await open(page, f);
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>(".draft-generate")?.disabled === false);
    const sample = (selector: string) => page.evaluate(async selector => {
      const panel = document.querySelector<HTMLElement>(".draft-preview-shell")!, footer = document.querySelector(".drawer-footer")!;
      const values = [{ height: panel.getBoundingClientRect().height, footer: footer.getBoundingClientRect().y }];
      document.querySelector<HTMLButtonElement>(selector)!.click();
      const started = performance.now();
      while (performance.now() - started < 400) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        values.push({ height: panel.getBoundingClientRect().height, footer: footer.getBoundingClientRect().y });
      }
      return values;
    }, selector);
    const opening = await sample(".draft-generate"), expanded = opening.at(-1)!.height;
    assert.equal(opening[0]!.height, 0); assert(expanded > 150);
    assert(opening.some(value => value.height > 0 && value.height < expanded - 1), "opening must pass through intermediate heights");
    assert(opening.every(value => Math.abs(value.footer - opening[0]!.footer) < 1));
    assert.equal(await page.locator(".draft-working-mark i").first().evaluate(node => getComputedStyle(node).animationName), "draft-working-wave");
    release(); await page.getByRole("button", { name: "填入表单", exact: true }).waitFor();
    assert.equal(await page.locator(".draft-result-content").evaluate(node => getComputedStyle(node).animationName), "draft-result-in");
    const closing = await sample(".draft-actions .button.primary");
    assert(closing[0]!.height > 150); assert.equal(closing.at(-1)!.height, 0);
    assert(closing.some(value => value.height > 0 && value.height < closing[0]!.height - 1));
    assert(closing.every(value => Math.abs(value.footer - closing[0]!.footer) < 1));
    assert.equal(await page.locator(".draft-preview-shell").getAttribute("inert"), "");
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("draft-generate")), true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await page.locator(".draft-preview-shell").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
    assert.equal(await page.locator(".draft-result-content").evaluate(node => getComputedStyle(node).animationName), "none");
    assert.equal((await f.repository.list(2026)).length, 0);
  } finally { release(); await browser.close(); await f.close(); }
});

it("preserves edits and a discard confirmation opened while a replacement is being revalidated", { skip: !executablePath, timeout: 45000 }, async () => {
  let calls = 0, unblock = () => {};
  const f = await overtimeFixture({ enabled: true, model: async request => { calls++; return draftModelResult(request); } });
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    await seedPersonalActivity(f.tasks, f.users.member!.id);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }); page.setDefaultTimeout(8000);
    await open(page, f); await page.locator("#entry-content").fill("确认前的原文");
    await page.getByRole("button", { name: "AI 起草", exact: true }).click();
    await page.getByRole("button", { name: "只补空白", exact: true }).waitFor();
    await page.getByRole("button", { name: "替换两项", exact: true }).click();
    const holdRead = async () => {
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
      unblock = release;
      await page.route("**/api/v1/overtime/ai/drafts/*", async route => { entered(); await gate; await route.continue(); }, { times: 1 });
      return { started, release };
    };
    const editing = await holdRead();
    await page.getByRole("button", { name: "确认替换", exact: true }).click(); await editing.started;
    await page.locator("#entry-content").fill("核对期间新写的内容"); await page.locator("#entry-outcome").fill("核对期间新写的产物");
    editing.release(); await page.getByRole("alert").filter({ hasText: "核对期间填写内容已变化" }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), "核对期间新写的内容");
    assert.equal(await page.locator("#entry-outcome").inputValue(), "核对期间新写的产物");
    const discarding = await holdRead();
    await page.getByRole("button", { name: "确认替换", exact: true }).click(); await discarding.started;
    await page.locator("#cancel-record").click(); await page.getByRole("button", { name: "继续填写", exact: true }).waitFor();
    discarding.release(); await page.waitForFunction(() => document.querySelector(".draft-generate")?.getAttribute("aria-busy") === "false");
    assert.equal(await page.locator("#entry-content").inputValue(), "核对期间新写的内容");
    assert.equal(await page.locator("#entry-outcome").inputValue(), "核对期间新写的产物");
    await page.getByRole("button", { name: "继续填写", exact: true }).click();
    await page.getByRole("button", { name: "确认替换", exact: true }).click();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#entry-content")?.value.includes("80%"));
    assert.equal(await page.locator("#entry-outcome").inputValue(), "具体产物待本人补充");
    assert.equal(calls, 1); assert.equal((await f.repository.list(2026)).length, 0);
  } finally { unblock(); await browser.close(); await f.close(); }
});
