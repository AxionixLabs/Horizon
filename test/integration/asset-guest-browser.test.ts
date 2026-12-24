import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";
import { startGuestFixture } from "../helpers/asset-guest.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

it("lets visitors enter without credentials, borrow and export assets, with no return or management actions", { skip: !executablePath }, async t => {
  const fixture = await startGuestFixture();
  t.after(() => fixture.close());
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", acceptDownloads: true });
  page.setDefaultTimeout(8000);
  const entry = page.getByRole("button", { name: /访客访问资产/ });
  await page.goto(fixture.base + "/management?returnTo=/reports/qa#tasks");
  await entry.click();
  await page.waitForURL(fixture.base + "/management#assets");
  const available = page.getByRole("row").filter({ hasText: "Guest Phone A" });
  const borrowed = page.getByRole("row").filter({ hasText: "Guest Phone B" });
  await borrowed.getByText("已借出", { exact: true }).waitFor();
  const links = page.getByRole("navigation", { name: "主导航" }).getByRole("link");
  assert.equal(await links.count(), 1);
  assert.equal(await links.first().getAttribute("href"), "#assets");
  for (const hash of ["#assets/notifications", "#settings", "#iris"]) {
    await page.goto(fixture.base + "/management" + hash);
    await page.waitForURL(fixture.base + "/management#assets");
    await borrowed.waitFor();
  }
  const restricted = page.getByRole("button", { name: /归还|编辑|新增资产|接口白名单|通知设置|删除/ });
  assert.equal(await restricted.count(), 0);
  await borrowed.getByRole("button", { name: "Guest Phone B" }).click();
  const detail = page.getByRole("dialog", { name: "Guest Phone B" });
  await detail.getByText("资产测试员").waitFor();
  assert.equal(await restricted.count(), 0);
  await detail.getByRole("button", { name: "关闭资产详情" }).click();

  await available.getByRole("button", { name: "借出", exact: true }).click();
  const borrow = page.getByRole("dialog", { name: "登记借出" });
  await borrow.getByRole("button", { name: "组内协调" }).click();
  await borrow.getByRole("button", { name: /选择使用人/ }).click();
  await page.getByRole("option", { name: /资产测试员/ }).click();
  await borrow.getByRole("button", { name: "登记借出" }).click();
  await available.getByText("已借出", { exact: true }).waitFor();
  await available.getByText("资产测试员").waitFor();
  assert.equal(await restricted.count(), 0);

  await page.getByRole("button", { name: "导出", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出 Excel" }).click(),
  ]);
  assert.match(download.suggestedFilename(), /\.xlsx$/);
  const workbook = unzipSync(await readFile(await download.path()));
  const sheet = strFromU8(workbook["xl/worksheets/sheet1.xml"]!);
  for (const value of ["Guest Phone A", "Guest Phone B", "资产测试员"]) assert.ok(sheet.includes(value), value);

  await page.getByRole("button", { name: /账号菜单/ }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await entry.waitFor();
  await page.reload();
  await entry.waitFor();
});
