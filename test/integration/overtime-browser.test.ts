import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { strFromU8, unzipSync } from "fflate";
import { overtimeFixture, overtimeInput } from "../helpers/overtime-fixture.js";
import type { OvertimeRecord } from "../../src/overtime/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function pageFor(browser: Browser, f: Awaited<ReturnType<typeof overtimeFixture>>, user: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  await context.addCookies([{ name: "overtime_session", value: f.cookies[user]!.slice("overtime_session=".length), url: f.base }]);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00+08:00"));
  await page.goto(`${f.base}/management#overtime`); return page;
}
async function ready(page: Page) { await page.locator('.ledger[aria-busy="false"]').waitFor(); }
async function noOverflow(page: Page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, "page must not overflow horizontally");
  const dialog = page.getByRole("dialog");
  if (await dialog.count()) {
    const box = await dialog.boundingBox(); assert(box); const size = page.viewportSize()!;
    assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1, "dialog stays in viewport");
    const backdrop = await page.locator(".overtime-backdrop").boundingBox(); assert(backdrop); assert.equal(backdrop.width, size.width, "backdrop also covers the reserved scrollbar gutter");
  }
}

it("integrates the ledger, fixed identity, quick times, calendar, draft recovery and responsive themed layout", { skip: !executablePath, timeout: 90000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  const errors: string[] = [];
  try {
    const page = await pageFor(browser, f, "member"); page.on("pageerror", error => errors.push(error.message)); await ready(page);
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    assert.equal(await page.locator("#entry-person").innerText(), "同名人员");
    assert.equal(await page.getByLabel("开始时间", { exact: true }).inputValue(), "18:45");
    for (const label of ["开始时间", "结束时间"]) {
      const input = page.getByLabel(label, { exact: true });
      await input.evaluate(element => {
        Object.defineProperty(element, "showPicker", { configurable: true, value() { element.dataset.pickerOpened = "true"; } });
      });
      const box = await input.boundingBox(); assert(box);
      await input.click({ position: { x: box.width * 0.65, y: box.height / 2 } });
      assert.equal(await input.getAttribute("data-picker-opened"), "true", "clicking the blank input area opens its picker");
      await input.evaluate(element => { Reflect.deleteProperty(element, "showPicker"); });
    }
    await page.locator("#entry-content").fill("放弃的新记录");
    await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await page.locator("#overtime-record").waitFor({ state: "detached" });
    assert.equal((await f.repository.list(2026)).length, 0, "X discards a new draft without saving");
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    assert.equal(await page.locator("#entry-content").inputValue(), "");
    await page.locator("#entry-date").fill("2026-12-01");
    await page.locator("#entry-content").fill("上线前核对开发流程与接口");
    await page.locator("#entry-outcome").fill("完成流程闭环验证");
    await page.getByRole("button", { name: "1.5 小时", exact: true }).click();
    assert.equal(await page.getByLabel("结束时间", { exact: true }).inputValue(), "20:15");
    await page.getByRole("button", { name: "1.5 小时", exact: true }).click();
    assert.equal(await page.getByLabel("结束时间", { exact: true }).inputValue(), ""); assert(await page.locator("#save-record").isDisabled());
    await page.getByLabel("开始时间", { exact: true }).fill("18:15"); await page.getByLabel("结束时间", { exact: true }).fill("19:44");
    assert(await page.locator("#save-record").isDisabled()); assert.match(await page.locator("#time-hint").innerText(), /59 分钟/);
    await page.getByRole("button", { name: "2 小时", exact: true }).click();
    assert.equal(await page.getByLabel("结束时间", { exact: true }).inputValue(), "20:45");
    await mkdir(".artifacts/overtime-integration", { recursive: true });
    for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await noOverflow(page); await page.screenshot({ path: `.artifacts/overtime-integration/form-${theme}.png` });
    }
    await page.getByRole("button", { name: "保存记录", exact: true }).click(); await page.locator("#overtime-record").waitFor({ state: "detached" }); await ready(page);
    assert.equal(await page.locator(".entry-row").count(), 1); assert.equal(await page.locator(".hours-value").innerText(), "2.0");
    await page.reload(); await ready(page); assert.equal(await page.locator(".entry-row").count(), 1);
    await page.locator(".entry-row").click(); await page.locator("#entry-content").fill("未保存的草稿");
    await page.evaluate(() => { location.hash = "#home"; }); await page.locator("#overtime-record").waitFor({ state: "detached" });
    await page.getByRole("link", { name: "加班清单", exact: true }).click();
    await page.locator("#overtime-record").waitFor(); assert.equal(await page.locator("#entry-content").inputValue(), "未保存的草稿");
    await page.locator("#cancel-record").click();
    await page.getByRole("button", { name: "继续填写", exact: true }).click(); assert.equal(await page.locator("#entry-content").inputValue(), "未保存的草稿");
    await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await page.locator("#overtime-record").waitFor({ state: "detached" });
    assert.equal((await f.repository.list(2026))[0]!.content, "上线前核对开发流程与接口", "X leaves the saved record unchanged");
    await page.locator(".entry-row").click();
    assert.equal(await page.locator("#entry-content").inputValue(), "上线前核对开发流程与接口");
    assert.equal(await page.locator("#delete-record").count(), 0, "members cannot delete their own records");
    await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await page.locator("#overtime-record").waitFor({ state: "detached" });
    assert.equal((await f.repository.list(2026)).length, 1, "closing the editor preserves the saved record");
    await page.getByRole("button", { name: "月历", exact: true }).click(); await page.locator(".calendar-day").first().waitFor();
    await page.locator('[data-date="2026-12-01"]').click(); assert.equal(await page.locator(".day-record").count(), 1);
    await page.locator('[data-date="2026-12-01"]').press("ArrowRight"); assert.equal(await page.locator('[data-date="2026-12-02"]').getAttribute("aria-pressed"), "true");
    for (const width of [1440, 1080, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await noOverflow(page);
      await page.screenshot({ path: `.artifacts/overtime-integration/calendar-${width}.png` });
    }
    await page.getByRole("button", { name: "填写这一天", exact: true }).click(); await noOverflow(page); await page.screenshot({ path: ".artifacts/overtime-integration/form-mobile.png" }); await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: /^选择年份/ }).click(); await page.getByLabel("输入年份").fill("2035"); await page.getByRole("button", { name: "前往", exact: true }).click(); await ready(page); assert.match(await page.locator("#year-number").innerText(), /2035/); assert.equal(await page.locator(".day-record").count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await f.close(); }
});

it("locks unauthorized entry, makes others read-only and configures the additive permission in settings", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const created = await f.call(`/api/v1/overtime/records/${f.newId()}`, "member", "PUT", overtimeInput()); assert.equal(created.status, 200);
    const locked = await pageFor(browser, f, "locked"); await locked.getByRole("heading", { name: "加班清单暂不可用" }).waitFor();
    assert.equal(await locked.locator(".entry-row").count(), 0); assert.equal(await locked.getByRole("link", { name: "加班清单", exact: true }).getAttribute("aria-disabled"), "true");
    const admin = await pageFor(browser, f, "admin"); await ready(admin); await admin.locator(".entry-row").click();
    assert.equal(await admin.getByRole("heading", { name: "查看记录", exact: true }).count(), 1);
    assert(await admin.locator("#entry-content").isDisabled()); assert.equal(await admin.locator("#save-record").count(), 0); assert.equal(await admin.locator("#delete-record").count(), 0);
    await admin.getByRole("button", { name: "关闭记录", exact: true }).click();
    const root = await pageFor(browser, f, "root"); await ready(root);
    await root.getByRole("link", { name: "数据设置", exact: true }).click();
    await root.locator("#settings-personnel > summary").click();
    await root.getByRole("tab", { name: "权限分组", exact: true }).click();
    const checkbox = root.getByRole("checkbox", { name: "访问加班清单", exact: true }); await checkbox.waitFor(); assert(await checkbox.isChecked());
    await checkbox.uncheck(); await root.getByRole("button", { name: "保存分组", exact: true }).click();
    await root.getByText("分组已保存，额外授权已更新，原有角色权限不变。", { exact: true }).waitFor();
    await admin.evaluate(() => window.dispatchEvent(new Event("focus"))); await admin.getByRole("heading", { name: "加班清单暂不可用" }).waitFor();
    const persisted = await f.repository.list(2026); assert.equal(persisted.length, 1); assert.equal(persisted[0]!.personId, f.users.member!.id);
    await root.getByRole("link", { name: "加班清单", exact: true }).click(); await ready(root); await root.locator(".entry-row").click(); await noOverflow(root);
    await root.screenshot({ path: ".artifacts/overtime-integration/readonly-after-settings.png" });
    const data = await (await f.call("/api/v1/overtime/records?year=2026", "root")).json() as { records: OvertimeRecord[] }; assert.equal(data.records.length, 1);
  } finally { await browser.close(); await f.close(); }
});

it("keeps members' and administrators' own records editable without a deletion control", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (const name of ["member", "admin"]) {
      const id = f.newId(), content = `${name} 的本人记录`;
      assert.equal((await f.call(`/api/v1/overtime/records/${id}`, name, "PUT", overtimeInput({ content }))).status, 200);
      const page = await pageFor(browser, f, name); await ready(page);
      await page.locator(".entry-row").filter({ hasText: content }).click();
      assert(await page.locator("#entry-content").isEnabled());
      assert.equal(await page.locator("#delete-record").count(), 0);
      await page.locator("#entry-content").fill(`${content}已修改`);
      await page.locator("#save-record").click(); await page.locator("#overtime-record").waitFor({ state: "detached" }); await ready(page);
      assert.equal((await f.repository.list(2026, f.users[name]!.id))[0]!.content, `${content}已修改`);
      await page.context().close();
    }
  } finally { await browser.close(); await f.close(); }
});

it("lets super administrators delete another person's record after confirmation while keeping its content read-only", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  const id = f.newId(), otherId = f.newId();
  try {
    assert.equal((await f.call(`/api/v1/overtime/records/${id}`, "member", "PUT", overtimeInput({ content: "超管删除验证" }))).status, 200);
    assert.equal((await f.call(`/api/v1/overtime/records/${otherId}`, "second", "PUT", overtimeInput({ content: "保留同名人员的记录" }))).status, 200);
    const page = await pageFor(browser, f, "root"); await ready(page);
    await page.locator(".entry-row").filter({ hasText: "超管删除验证" }).click();
    assert(await page.locator("#entry-content").isDisabled()); assert.equal(await page.locator("#save-record").count(), 0);
    await page.locator("#delete-record").click();
    assert.match(await page.locator(".confirm-actions").innerText(), /同名人员.*2026-12-01/);
    await page.getByRole("button", { name: "取消删除", exact: true }).click();
    assert.equal((await f.repository.list(2026)).length, 2); assert.equal(await page.evaluate(() => document.activeElement?.id), "delete-record");
    assert.equal((await f.call(`/api/v1/overtime/records/${id}`, "member", "PUT", overtimeInput({ revision: 1, content: "本人刚修改的内容" }))).status, 200);
    await page.locator("#delete-record").click(); await page.getByRole("button", { name: "确认删除", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "记录已更新" }).waitFor(); assert.equal((await f.repository.list(2026)).length, 2);
    await page.reload(); await ready(page); await page.setViewportSize({ width: 390, height: 820 });
    await page.locator(".entry-row").filter({ hasText: "本人刚修改的内容" }).click();
    await page.locator("#delete-record").click(); await noOverflow(page);
    for (const name of ["取消删除", "确认删除"]) {
      const button = await page.getByRole("button", { name, exact: true }).boundingBox(); assert(button);
      assert(button.x >= 0 && button.x + button.width <= 390 && button.y + button.height <= 820);
    }
    await page.getByRole("button", { name: "确认删除", exact: true }).click(); await page.locator("#overtime-record").waitFor({ state: "detached" }); await ready(page);
    assert.equal(await page.locator(".entry-row").count(), 1); assert.match(await page.locator(".entry-row").innerText(), /保留同名人员的记录/);
    assert.deepEqual((await f.repository.list(2026)).map(record => record.id), [otherId]);
    assert.match(await page.locator(".annual-stats").innerText(), /2\.0/);
  } finally { await browser.close(); await f.close(); }
});

it("keeps list geometry and inputs on failures, exports all filtered pages, and detects stale edits", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (let day = 1; day <= 24; day++) {
      const created = await f.call(`/api/v1/overtime/records/${f.newId()}`, "member", "PUT", overtimeInput({ date: `2026-12-${String(day).padStart(2, "0")}`, content: day === 24 ? '<img src=x onerror="window.__injected=true">长文本'.repeat(50) : `记录 ${day}` })); assert.equal(created.status, 200);
    }
    const page = await pageFor(browser, f, "member"); await ready(page); assert.equal(await page.locator(".entry-row").count(), 20);
    await noOverflow(page);
    await page.getByRole("button", { name: "更多导出方式", exact: true }).click();
    const download = page.waitForEvent("download"); await page.getByRole("button", { name: "下载 CSV", exact: true }).click();
    const stream = await (await download).createReadStream(); const parts: Buffer[] = []; for await (const part of stream!) parts.push(Buffer.from(part));
    assert.equal(Buffer.concat(parts).toString("utf8").split("\r\n").length, 25, "exports all 24 records, not just the visible 20");
    await page.getByRole("button", { name: "更多导出方式", exact: true }).click();
    const excel = page.waitForEvent("download"); await page.getByRole("button", { name: "下载 Excel", exact: true }).click();
    const excelFile = await excel; assert.equal(excelFile.suggestedFilename(), "加班清单-2026-12.xlsx");
    const excelParts: Buffer[] = []; for await (const part of (await excelFile.createReadStream())!) excelParts.push(Buffer.from(part));
    const sheet = strFromU8(unzipSync(Buffer.concat(excelParts))["xl/worksheets/sheet1.xml"]!);
    assert.equal(sheet.match(/<row /g)?.length, 25, "Excel also includes records beyond the first page");
    assert.equal(await page.evaluate(() => "__injected" in window), false); assert.equal(await page.locator(".work-title img").count(), 0);
    await page.getByRole("button", { name: "下一页", exact: true }).click(); assert.equal(await page.locator(".entry-row").count(), 4);
    const geometry = await page.locator(".ledger").boundingBox(); await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await ready(page);
    assert.deepEqual(await page.locator(".ledger").boundingBox(), geometry); assert.equal(await page.locator(".entry-row").count(), 4);
    await page.locator(".entry-row").first().click(); await page.locator("#entry-content").fill("当前输入不会因保存失败丢失");
    await page.route("**/api/v1/overtime/records/*", route => route.request().method() === "PUT" ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "暂时保存失败" }) }) : route.continue());
    const saveBox = await page.locator("#save-record").boundingBox(); await page.locator("#save-record").click(); await page.getByRole("alert").filter({ hasText: "暂时保存失败" }).waitFor();
    assert.equal(await page.locator("#entry-content").inputValue(), "当前输入不会因保存失败丢失"); assert.deepEqual(await page.locator("#save-record").boundingBox(), saveBox);
    await page.unroute("**/api/v1/overtime/records/*");
    const date = await page.locator("#entry-date").inputValue(); const records = await f.repository.list(2026, f.users.member!.id); const original = records.find(record => record.date === date)!;
    assert.equal((await f.call(`/api/v1/overtime/records/${original.id}`, "member", "PUT", overtimeInput({ date, revision: original.revision, content: "另一个窗口已修改" }))).status, 200);
    await page.locator("#save-record").click(); await page.getByRole("alert").filter({ hasText: "其他窗口更新" }).waitFor(); assert.equal(await page.locator("#entry-content").inputValue(), "当前输入不会因保存失败丢失");
    await page.getByRole("button", { name: "关闭记录", exact: true }).click(); await page.locator("#overtime-record").waitFor({ state: "detached" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await ready(page); await page.locator(".entry-row").first().click(); assert.equal(await page.locator("#entry-content").inputValue(), "另一个窗口已修改");
    assert.equal(await page.locator("#delete-record").count(), 0); assert.equal((await f.repository.list(2026)).length, 24);
    await page.getByRole("button", { name: "关闭记录", exact: true }).click(); await page.locator("#overtime-record").waitFor({ state: "detached" });
    assert.equal((await f.call(`/api/v1/overtime/records/${original.id}?revision=${original.revision + 1}`, "root", "DELETE")).status, 204);
    await page.reload(); await ready(page); await page.getByRole("button", { name: "下一页", exact: true }).click();
    assert.equal(await page.locator(".entry-row").count(), 3); assert.equal((await f.repository.list(2026)).length, 23);
  } finally { await browser.close(); await f.close(); }
});

it("downloads today in one click with fresh scoped data, stable controls and no duplicate requests", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (const [user, date, content] of [["member", "2026-12-01", "甲的当日记录"], ["second", "2026-12-01", "乙的当日记录"], ["member", "2026-11-30", "历史记录"]]) {
      assert.equal((await f.call(`/api/v1/overtime/records/${f.newId()}`, user, "PUT", overtimeInput({ date, content }))).status, 200);
    }
    const page = await pageFor(browser, f, "member"); await ready(page);
    await page.getByRole("button", { name: /^选择年份/ }).click(); await page.getByLabel("输入年份").fill("2035"); await page.getByRole("button", { name: "前往", exact: true }).click(); await ready(page);
    await page.getByRole("searchbox", { name: "搜索记录" }).fill("不匹配任何记录");
    const button = page.getByRole("button", { name: "导出当日", exact: true }), bounds = await button.boundingBox();
    let requests = 0, release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/v1/overtime/records?year=2026", async route => { requests++; await gate; await route.continue(); });
    const pending = page.waitForEvent("download"); await button.click();
    assert(await button.isDisabled()); assert.equal(await button.getAttribute("aria-busy"), "true"); assert.deepEqual(await button.boundingBox(), bounds);
    await button.evaluate(element => (element as HTMLButtonElement).click()); release();
    const file = await pending; assert.equal(file.suggestedFilename(), "加班清单-2026-12-01.xlsx"); assert.equal(requests, 1);
    const parts: Buffer[] = []; for await (const part of (await file.createReadStream())!) parts.push(Buffer.from(part));
    const sheet = strFromU8(unzipSync(Buffer.concat(parts))["xl/worksheets/sheet1.xml"]!);
    assert(sheet.includes("甲的当日记录")); assert(!sheet.includes("乙的当日记录")); assert(!sheet.includes("历史记录")); assert.equal(sheet.match(/<row /g)?.length, 2);
    await page.unroute("**/api/v1/overtime/records?year=2026");
    await page.getByRole("button", { name: "更多导出方式", exact: true }).click();
    await page.getByLabel("其他日期", { exact: true }).fill("2026-11-30");
    const earlier = page.waitForEvent("download"); await page.getByRole("button", { name: "导出所选日期", exact: true }).click();
    assert.equal((await earlier).suggestedFilename(), "加班清单-2026-11-30.xlsx");

    const admin = await pageFor(browser, f, "admin"); await ready(admin);
    const all = admin.waitForEvent("download"); await admin.getByRole("button", { name: "导出当日", exact: true }).click();
    const allParts: Buffer[] = []; for await (const part of (await (await all).createReadStream())!) allParts.push(Buffer.from(part));
    const allSheet = strFromU8(unzipSync(Buffer.concat(allParts))["xl/worksheets/sheet1.xml"]!);
    assert(allSheet.includes("甲的当日记录")); assert(allSheet.includes("乙的当日记录")); assert(!allSheet.includes("历史记录"));
    let downloads = 0; page.on("download", () => downloads++);
    await page.clock.setFixedTime(new Date("2026-12-02T12:00:00+08:00")); await button.click();
    await page.getByText("2026-12-02 暂无可导出的加班记录", { exact: true }).waitFor(); assert.equal(downloads, 0, "empty day does not download a misleading empty workbook");
    await page.route("**/api/v1/overtime/records?year=2026", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "读取失败测试" }) }));
    await button.click(); await page.getByRole("alert").filter({ hasText: "读取失败测试" }).waitFor(); assert.equal(downloads, 0); assert.deepEqual(await button.boundingBox(), bounds);
    await page.unroute("**/api/v1/overtime/records?year=2026");

    await mkdir(".artifacts/overtime-integration", { recursive: true });
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await noOverflow(page);
      await page.getByRole("button", { name: "更多导出方式", exact: true }).click();
      const menu = await page.locator("#overtime-export-menu").boundingBox(); assert(menu); assert(menu.x >= 0 && menu.x + menu.width <= width, "export menu remains inside viewport");
      await page.screenshot({ path: `.artifacts/overtime-integration/export-${width}.png` });
      await page.keyboard.press("Escape"); assert.equal(await page.getByRole("button", { name: "更多导出方式", exact: true }).evaluate(element => element === document.activeElement), true);
    }
    await f.security.updateGroup(f.group.id, { memberIds: [] }); await button.click(); await page.getByRole("heading", { name: "加班清单暂不可用" }).waitFor(); assert.equal(downloads, 0);
  } finally { await browser.close(); await f.close(); }
});

it("closes transient overlays on navigation, uses today's date after midnight, and contains the year picker in a short viewport", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await pageFor(browser, f, "member"); await ready(page);
    await page.clock.setFixedTime(new Date("2026-12-02T00:01:00+08:00"));
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    assert.equal(await page.locator("#entry-date").inputValue(), "2026-12-02", "creation reads the date at click time after an idle midnight");
    await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    await page.getByRole("button", { name: /^选择年份/ }).click();
    await page.evaluate(() => { location.hash = "#home"; });
    await page.locator("#overtime-year").waitFor({ state: "detached" });
    assert.equal(await page.locator("[data-platform-dialog]").count(), 0);
    await page.getByRole("link", { name: "加班清单", exact: true }).click(); await ready(page);
    assert.equal(await page.locator("#overtime-year").count(), 0, "returning does not reopen a dismissed picker");
    await page.setViewportSize({ width: 640, height: 320 });
    await page.getByRole("button", { name: /^选择年份/ }).click(); await noOverflow(page);
    await page.getByLabel("输入年份").fill("1900"); await page.getByRole("button", { name: "前往", exact: true }).click(); await ready(page);
    assert(await page.getByRole("button", { name: "上一年", exact: true }).isDisabled());
    await page.getByRole("button", { name: /^选择年份/ }).click(); await page.getByLabel("输入年份").fill("9999");
    await page.getByRole("button", { name: "前往", exact: true }).click(); await ready(page);
    assert(await page.getByRole("button", { name: "下一年", exact: true }).isDisabled());
    await page.getByRole("button", { name: "更多导出方式", exact: true }).click();
    await page.evaluate(() => { location.hash = "#home"; });
    await page.waitForFunction(() => !document.querySelector("#overtime-export-menu")?.matches(":popover-open"));
  } finally { await browser.close(); await f.close(); }
});

it("requires complete entries and keeps a single record compact in the list and calendar", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await pageFor(browser, f, "member"); await ready(page);
    await page.getByRole("button", { name: "填写记录", exact: true }).click();
    const save = page.locator("#save-record");
    assert(await save.isDisabled());
    await page.locator("#record-form").evaluate(form => (form as HTMLFormElement).requestSubmit());
    await page.getByRole("alert").filter({ hasText: "请填写加班内容" }).waitFor();
    assert.equal((await f.repository.list(2026)).length, 0);
    await page.locator("#entry-content").fill("完成发布前回归与设备连接验证");
    await page.getByRole("button", { name: "2 小时", exact: true }).click();
    assert(await save.isDisabled(), "outcome is required even when content and time are complete");
    await page.locator("#entry-outcome").fill(" \n "); assert(await save.isDisabled());
    await page.locator("#entry-outcome").fill("完成回归检查并归档验证结果"); assert(await save.isEnabled());
    await page.getByLabel("开始时间", { exact: true }).fill(""); await page.getByLabel("结束时间", { exact: true }).fill("");
    assert(await save.isDisabled(), "clearing all times cannot create an incomplete record");
    await page.getByLabel("开始时间", { exact: true }).fill("18:45"); await page.getByLabel("结束时间", { exact: true }).fill("20:45");
    await save.click(); await page.locator("#overtime-record").waitFor({ state: "detached" }); await ready(page);
    assert.equal((await f.repository.list(2026)).length, 1);
    const notice = page.getByRole("button", { name: "关闭提示", exact: true });
    if (await notice.isVisible()) await notice.click();
    await mkdir(".artifacts/overtime-compact", { recursive: true });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 }); await noOverflow(page);
      assert.equal(await page.locator(".ledger-footer").count(), 0, "one page has no inactive pagination bar");
      assert.equal(await page.locator(".toolbar .custom-select-trigger").count(), 0);
      assert.doesNotMatch(await page.locator(".overtime-app .workspace").innerText(), /已填写|待补充|全部人员|全部状态/);
      const row = await page.locator(".entry-row").boundingBox(), ledger = await page.locator(".ledger").boundingBox(); assert(row && ledger);
      assert(ledger.y + ledger.height - row.y - row.height <= 2, "the panel ends at the last record instead of reserving empty rows");
      const search = page.getByRole("searchbox", { name: "搜索记录" });
      await search.fill("设备连接"); assert.equal(await page.locator(".entry-row").count(), 1);
      await search.fill("没有这条记录"); await page.getByRole("heading", { name: "没有匹配的记录" }).waitFor();
      await page.getByRole("button", { name: "清除搜索", exact: true }).click(); assert.equal(await page.locator(".entry-row").count(), 1);
      if (width !== 320) {
        await page.getByRole("heading", { name: "加班清单", exact: true }).click(); await page.mouse.move(0, 0);
        await page.screenshot({ path: `.artifacts/overtime-compact/list-${width}.png`, fullPage: true });
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "月历", exact: true }).click();
    const agenda = await page.locator(".day-agenda").boundingBox(), record = await page.locator(".day-record").boundingBox(), actions = await page.locator(".day-actions").boundingBox(); assert(agenda && record && actions);
    assert(agenda.height < 320, "a one-record calendar sidebar also fits its content");
    assert(actions.y - record.y - record.height <= 2, "calendar actions follow the record without a blank filler area");
    assert(await page.locator(".day-record").isVisible());
    await page.locator(".day-record").click(); assert.equal(await page.locator("#entry-content").inputValue(), "完成发布前回归与设备连接验证");
  } finally { await browser.close(); await f.close(); }
});

it("keeps long records, toolbars, export menus and the editor aligned across themes and compact viewports", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await overtimeFixture(), browser = await chromium.launch({ headless: true, executablePath });
  try {
    await f.accounts.saveUser({ ...f.users.member!, displayName: "长姓名布局验证".repeat(8) });
    assert.equal((await f.call(`/api/v1/overtime/records/${f.newId()}`, "member", "PUT", overtimeInput({ content: "连续长内容LongUnbrokenContent".repeat(100), outcome: "第一行成果\n第二行成果".repeat(100) }))).status, 200);
    const page = await pageFor(browser, f, "root"); await ready(page);
    await mkdir(".artifacts/overtime-integration/final", { recursive: true });
    for (const theme of ["blueprint", "paper", "ocean", "amber"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      for (const width of [1440, 1080, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 }); await noOverflow(page);
        const row = await page.locator(".entry-row").boundingBox(), main = await page.locator(".ledger").boundingBox(); assert(row && main); assert(row.x >= main.x && row.x + row.width <= main.x + main.width);
        const buttons = await Promise.all(["导出当日", "填写记录"].map(name => page.getByRole("button", { name, exact: true }).boundingBox()));
        assert(buttons[0] && buttons[1]); assert.equal(buttons[0].y, buttons[1].y); assert.equal(buttons[0].height, buttons[1].height);
        assert.equal(await page.locator(".toolbar .custom-select-trigger").count(), 0, "people and status dropdowns are removed");
        const search = await page.locator(".search-control").boundingBox(); assert(search); assert.equal(search.height, 40);
        if (width === 1440 || width === 390) {
          await page.getByRole("button", { name: "更多导出方式", exact: true }).click();
          await page.screenshot({ path: `.artifacts/overtime-integration/final/${theme}-${width}.png` });
          await page.keyboard.press("Escape");
        }
      }
      await page.locator(".entry-row").click(); await noOverflow(page);
      assert.equal(await page.locator("#entry-person").innerText(), "长姓名布局验证".repeat(8));
      await page.screenshot({ path: `.artifacts/overtime-integration/final/${theme}-readonly-320.png` });
      await page.getByRole("button", { name: "关闭记录", exact: true }).click();
    }
  } finally { await browser.close(); await f.close(); }
});
