import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { overtimeFixture } from "../helpers/overtime-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function openPage(browser: Browser, f: Awaited<ReturnType<typeof overtimeFixture>>, user = "member") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "Asia/Shanghai", reducedMotion: "reduce" });
  await context.addCookies([{ name: "overtime_session", value: f.cookies[user]!.slice("overtime_session=".length), url: f.base }]);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00+08:00"));
  await page.goto(`${f.base}/management#overtime`);
  await page.locator('.ledger[aria-busy="false"]').waitFor();
  return page;
}

it("selects overtime dates by calendar or keyboard, preserves draft isolation and enforces date limits", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await openPage(browser, f), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    const input = page.locator("#entry-date"), trigger = page.getByRole("button", { name: "打开日期选择器" });
    const popup = page.getByRole("dialog", { name: "选择加班日期" });
    assert.equal(await input.getAttribute("type"), "text");
    await page.locator("#entry-content").fill("日期调整保留这段内容");
    await page.locator("#entry-outcome").fill("完成日期选择验证");
    await trigger.click(); await popup.waitFor();
    assert.equal(await popup.getByRole("gridcell", { selected: true }).innerText(), "1");
    await popup.getByRole("button", { name: "下个月", exact: true }).click();
    await popup.getByRole("button", { name: "2027年1月6日 周三", exact: true }).click();
    assert.equal(await input.inputValue(), "2027-01-06");
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
    assert.match(await trigger.innerText(), /周三/);
    assert.equal(await page.locator("#entry-content").inputValue(), "日期调整保留这段内容");
    assert.equal((await f.repository.list(2027)).length, 0, "selecting a date does not save the draft");

    await trigger.click(); await popup.getByRole("button", { name: "切换年月" }).click();
    await popup.getByLabel("年份", { exact: true }).fill("1899");
    assert(await popup.getByRole("button", { name: "2 月", exact: true }).isDisabled());
    await popup.getByLabel("年份", { exact: true }).fill("2024");
    await popup.getByRole("button", { name: "2 月", exact: true }).click();
    await popup.getByRole("button", { name: "2024年2月29日 周四", exact: true }).click();
    assert.equal(await input.inputValue(), "2024-02-29");
    await input.press("ArrowDown"); await page.keyboard.press("Shift+PageDown");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-picker-date")), "2025-02-28");
    await page.keyboard.press("Enter"); assert.equal(await input.inputValue(), "2025-02-28");
    await input.fill("2026-12-31"); await input.press("ArrowDown"); await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-picker-date")), "2027-01-01");
    await page.keyboard.press("Home");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-picker-date")), "2026-12-28");
    await page.keyboard.press("End"); await page.keyboard.press("Enter");
    assert.equal(await input.inputValue(), "2027-01-03");

    for (const [date, arrow, button] of [["1900-01-01", "ArrowLeft", "上个月"], ["9999-12-31", "ArrowRight", "下个月"]]) {
      await input.fill(date!); await trigger.click();
      assert(await popup.getByRole("button", { name: button!, exact: true }).isDisabled());
      await page.keyboard.press(arrow!);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-picker-date")), date);
      assert.doesNotMatch(await popup.innerText(), /NaN/);
      await page.keyboard.press("Escape");
      assert.equal(await popup.count(), 0);
      assert.equal(await page.getByRole("dialog", { name: "填写记录", exact: true }).count(), 1, "Escape closes only the calendar");
    }
    await trigger.click(); await popup.getByRole("button", { name: "清除", exact: true }).click();
    assert.equal(await input.inputValue(), "");
    await trigger.click(); assert(await popup.getByRole("button", { name: "清除", exact: true }).isDisabled());
    await page.locator("#entry-content").click(); assert.equal(await popup.count(), 0, "outside click dismisses calendar without losing the draft");
    await page.getByRole("button", { name: "2 小时", exact: true }).click();
    await input.fill("2025-02-29"); assert(await page.locator("#save-record").isDisabled());
    assert.match(await page.locator("#save-record").getAttribute("title") ?? "", /请选择有效日期/);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    await trigger.click();
    await page.clock.setFixedTime(new Date("2026-12-02T00:01:00+08:00"));
    await popup.getByRole("button", { name: /^今天/ }).click(); assert.equal(await input.inputValue(), "2026-12-02", "Today uses the local date at click time, including after midnight");
    await page.locator("#save-record").click(); await page.locator("#overtime-record").waitFor({ state: "detached" });
    const records = await f.repository.list(2026); assert.equal(records.length, 1); assert.equal(records[0]!.date, "2026-12-02");
    const admin = await openPage(browser, f, "admin"); await admin.locator(".entry-row").click();
    assert(await admin.locator("#entry-date").isDisabled());
    assert(await admin.getByRole("button", { name: "打开日期选择器" }).isDisabled());
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

it("keeps the date slip and Today/Clear aligned across themes, narrow screens and short viewports", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await openPage(browser, f);
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    await page.locator("#entry-content").fill("核验发布版本的登录与设备连接流程");
    await page.locator("#entry-outcome").fill("完成回归检查，整理验证结果");
    const trigger = page.getByRole("button", { name: "打开日期选择器" }), popup = page.getByRole("dialog", { name: "选择加班日期" });
    await mkdir(".artifacts/overtime-date-picker", { recursive: true });
    for (const [width, height, theme] of [[1440, 1000, "blueprint"], [1080, 800, "paper"], [768, 600, "ocean"], [390, 844, "amber"], [320, 480, "blueprint"], [800, 360, "paper"]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await trigger.click(); await popup.waitFor();
      const box = await popup.boundingBox(); assert(box);
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `${width}: calendar stays in the viewport`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert(await page.locator(".ot-date-control").evaluate(element => element.scrollWidth <= element.clientWidth), `${width}: date and weekday fit`);
      assert(await popup.locator(".ot-date-day").evaluateAll(days => days.every(element => {
        const box = element.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        return box.height === 32 && Math.abs((text.top + text.bottom - box.top - box.bottom) / 2) <= 2
          && Math.abs((text.left + text.right - box.left - box.right) / 2) <= 1;
      })), "all date numerals, including Today and the selected day, share the same centered alignment");
      const rect = await page.locator(".record-meta").boundingBox();
      for (const name of [/^今天/, /^清除$/]) {
        const button = popup.getByRole("button", { name }), before = await button.boundingBox();
        await button.hover(); assert.deepEqual(await button.boundingBox(), before, "hover must not move or resize an action");
        assert.equal(await button.evaluate(element => {
          const box = element.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(element);
          const text = range.getBoundingClientRect();
          return text.top >= box.top && text.bottom <= box.bottom && Math.abs((text.top + text.bottom - box.top - box.bottom) / 2) <= 2;
        }), true, "action text stays vertically centered inside its button");
      }
      assert.deepEqual(await page.locator(".record-meta").boundingBox(), rect, "popup interaction does not shift the form");
      if (width === 1440 || width === 390) await page.screenshot({ path: `.artifacts/overtime-date-picker/calendar-${width}.png` });
      if (height === 360) {
        await popup.locator('[data-picker-date="2026-12-01"]').focus();
        for (let week = 0; week < 4; week++) await page.keyboard.press("ArrowDown");
        assert(await popup.evaluate(element => {
          const body = element.querySelector(".ot-date-body")!.getBoundingClientRect(), active = document.activeElement!.getBoundingClientRect();
          return active.top >= body.top && active.bottom <= body.bottom;
        }), "keyboard navigation scrolls the focused day into the calendar's visible area");
      }
      await page.keyboard.press("Escape");
    }
  } finally { await browser.close(); await f.close(); }
});
