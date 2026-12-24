import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { it, type TestContext } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";
import { startGuestFixture } from "../helpers/asset-guest.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

async function assetBrowser(t: TestContext) {
  const fixture = await startGuestFixture();
  t.after(() => fixture.close());
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", acceptDownloads: true });
  page.setDefaultTimeout(8000);
  return { fixture, page };
}

it("lets visitors enter without credentials, borrow and export assets, with no return or management actions", { skip: !executablePath }, async t => {
  const { fixture, page } = await assetBrowser(t);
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

async function signInMember(t: TestContext, withGroup: boolean) {
  const { fixture, page } = await assetBrowser(t);
  const { security, base } = fixture;
  const member = await security.createUser({ personnelId: "tester", roles: ["member"] });
  if (withGroup) {
    const group = await security.createGroup("测试设备维护组", "", ["assets:manage", "assets:return"]);
    await security.updateGroup(group.id, { memberIds: [member.id] });
  }
  await page.goto(base + "/management#assets");
  await page.getByLabel("账号", { exact: true }).fill(member.username);
  await page.getByLabel("密码", { exact: true }).fill(member.initialPassword);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  const borrowed = page.getByRole("row").filter({ hasText: "Guest Phone B" });
  await borrowed.getByText("已借出", { exact: true }).waitFor();
  await page.getByRole("button", { name: "借出", exact: true }).waitFor();
  await page.getByRole("button", { name: "导出", exact: true }).waitFor();
  return { page, base, security, member, borrowed, detail: page.getByRole("dialog", { name: "Guest Phone B" }) };
}

it("keeps ordinary members out of asset management and returns, including direct notification links", { skip: !executablePath }, async t => {
  const { page, base, borrowed, detail } = await signInMember(t, false);
  const restricted = page.getByRole("button", { name: /归还|编辑资料|新增资产|接口白名单|通知设置|删除所选/ });
  assert.equal(await restricted.count(), 0);
  assert.equal(await page.getByRole("checkbox", { name: "选择当前页全部资产" }).count(), 0);
  await borrowed.getByRole("button", { name: "Guest Phone B" }).click();
  await detail.getByText("资产测试员").waitFor();
  assert.equal(await restricted.count(), 0);
  await detail.getByRole("button", { name: "关闭资产详情" }).click();
  await page.goto(base + "/management#assets/notifications");
  await page.reload();
  await page.waitForURL(base + "/management#assets");
  await borrowed.waitFor();
  assert.equal(await page.getByRole("heading", { name: "通知设置" }).count(), 0);
  assert.equal(await restricted.count(), 0);
});

it("refreshes asset actions and exits notification settings when the same session loses access", { skip: !executablePath }, async t => {
  const { page, base, security, member, borrowed } = await signInMember(t, false);
  const group = await security.createGroup("资产管理员", "", ["assets:manage", "assets:return"]);
  await security.updateGroup(group.id, { memberIds: [member.id] });
  await page.reload();
  await borrowed.getByRole("button", { name: "归还", exact: true }).waitFor();
  await page.getByRole("button", { name: "通知设置" }).click();
  await page.getByRole("heading", { name: "通知设置" }).waitFor();
  await security.updateGroup(group.id, { memberIds: [] });
  await page.reload();
  await page.waitForURL(base + "/management#assets");
  await borrowed.waitFor();
  assert.equal(await page.getByRole("button", { name: /归还|通知设置|新增资产/ }).count(), 0);
});

it("enables returns and asset administration for an explicitly authorized member group", { skip: !executablePath }, async t => {
  const { page, base, borrowed, detail } = await signInMember(t, true);
  await borrowed.getByRole("button", { name: "归还", exact: true }).waitFor();
  await borrowed.getByRole("button", { name: /编辑资料/ }).waitFor();
  await borrowed.getByRole("button", { name: "Guest Phone B", exact: true }).click();
  await detail.getByRole("button", { name: "编辑资料" }).waitFor();
  await detail.getByRole("button", { name: "登记归还" }).click();
  await page.getByRole("dialog", { name: "登记归还" }).getByRole("button", { name: "登记归还" }).click();
  await detail.getByRole("button", { name: "登记借出" }).waitFor();
  await detail.getByRole("button", { name: "关闭资产详情" }).click();
  await borrowed.getByText("空闲", { exact: true }).waitFor();

  await page.getByRole("button", { name: "新增资产" }).click();
  const create = page.getByRole("dialog", { name: "新增资产" });
  await create.getByLabel("型号").fill("Group Phone C");
  await create.getByRole("button", { name: "新增资产" }).click();
  const added = page.getByRole("row").filter({ hasText: "Group Phone C" });
  await added.getByRole("checkbox").check();
  await page.getByRole("button", { name: "删除所选" }).waitFor();
  await page.getByRole("button", { name: "取消选择" }).click();

  await page.getByRole("button", { name: "接口白名单" }).click();
  const clients = page.getByRole("dialog", { name: "接口白名单" });
  await clients.getByText("白名单测试员").waitFor();
  assert.equal(await clients.getByRole("button", { name: "保存白名单" }).isEnabled(), true);
  await clients.getByRole("button", { name: "关闭" }).last().click();
  await page.getByRole("button", { name: "通知设置" }).click();
  await page.waitForURL(base + "/management#assets/notifications");
  await page.getByRole("heading", { name: "通知设置" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "保存模板" }).isEnabled(), true);
  await page.getByRole("button", { name: "返回资产管理" }).click();
  await added.waitFor();
});
