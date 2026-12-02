import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { overtimeFixture } from "../helpers/overtime-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
it("keeps the general AI settings compact, stable while saving, persistent and reflected in the editor", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  let release!: () => void;
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    await context.addCookies([{ name: "overtime_session", value: f.cookies.root!.split("=")[1]!, url: f.base }]);
    const page = await context.newPage(); page.setDefaultTimeout(8000); const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${f.base}/management#settings`);
    const section = page.locator("#settings-ai-capabilities"); await section.locator("summary").click();
    const toggle = page.getByRole("switch", { name: "加班单起草", exact: true }); await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    const editor = await context.newPage(); editor.setDefaultTimeout(8000);
    await editor.goto(`${f.base}/management#overtime`); await editor.locator('.ledger[aria-busy="false"]').waitFor();
    await editor.getByRole("button", { name: "填写记录", exact: true }).click();
    const draftButton = editor.getByRole("button", { name: "AI 起草", exact: true }); assert.equal(await draftButton.isDisabled(), true);
    const before = await section.boundingBox(), position = await toggle.boundingBox();
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/v1/ai-capabilities/overtime.draft", async route => { await gate; await route.continue(); });
    await toggle.click(); await page.locator('.ai-capability-switch[aria-busy="true"]').waitFor();
    assert.equal(await toggle.isDisabled(), true); assert.deepEqual(await toggle.boundingBox(), position); assert.deepEqual(await section.boundingBox(), before);
    release(); await page.locator('.ai-capability-switch[aria-checked="true"][aria-busy="false"]').waitFor();
    assert.deepEqual(await toggle.boundingBox(), position); assert.deepEqual(await section.boundingBox(), before);
    await editor.evaluate(() => window.dispatchEvent(new Event("focus")));
    await draftButton.waitFor(); await editor.waitForFunction(() => document.querySelector<HTMLButtonElement>(".draft-generate")?.disabled === false);
    await page.reload(); await page.locator('.ai-capability-switch[aria-checked="true"]').waitFor();
    await mkdir(".artifacts/overtime-ai", { recursive: true });
    await section.getByRole("button", { name: "提示词", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "提示词", exact: true }), prompt = dialog.getByLabel("写作口径", { exact: true });
    assert.match(await prompt.inputValue(), /当天真实进度/);
    const savedPrompt = "按真实任务描述加班内容。\n".repeat(180);
    await prompt.fill(savedPrompt);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const bounds = (await dialog.boundingBox())!, save = (await dialog.getByRole("button", { name: "保存提示词" }).boundingBox())!;
      assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= 801);
      assert(save.y + save.height <= bounds.y + bounds.height);
      assert.equal(await dialog.evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
      await dialog.screenshot({ path: `.artifacts/overtime-ai/prompt-${width}.png` });
    }
    await dialog.getByRole("button", { name: "保存提示词" }).click(); await dialog.waitFor({ state: "hidden" });
    assert.equal((await f.aiSettingsRepository.get("overtime.draft")).prompt, savedPrompt.trim());
    assert.equal((await f.aiSettingsRepository.get("overtime.draft")).enabled, true);
    await page.reload(); await section.getByRole("button", { name: "提示词", exact: true }).click();
    assert.equal(await prompt.inputValue(), savedPrompt.trim());
    await dialog.getByRole("button", { name: "取消", exact: true }).click(); await dialog.waitFor({ state: "hidden" });
    for (const [theme, width] of [["blueprint", 1440], ["paper", 1080], ["ocean", 768], ["amber", 390]] as const) {
      await page.setViewportSize({ width, height: 900 }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await section.scrollIntoViewIfNeeded();
      assert.equal(await section.evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
      const control = (await toggle.boundingBox())!, box = (await section.boundingBox())!;
      assert(control.x >= box.x && control.x + control.width <= box.x + box.width + 1);
      await section.screenshot({ path: `.artifacts/overtime-ai/settings-${theme}-${width}.png` });
    }
    await toggle.click(); await page.locator('.ai-capability-switch[aria-checked="false"][aria-busy="false"]').waitFor();
    await editor.evaluate(() => window.dispatchEvent(new Event("focus")));
    await editor.waitForFunction(() => document.querySelector<HTMLButtonElement>(".draft-generate")?.disabled === true);
    assert.equal((await f.repository.list(2026)).length, 0); assert.deepEqual(errors, []);
  } finally { release?.(); await browser.close(); await f.close(); }
});
