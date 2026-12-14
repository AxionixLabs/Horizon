import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { it } from "node:test";
import { chromium, type Page } from "playwright-core";
import { createRelayApplication } from "../../src/application.js";
import { createRelayHttpServer } from "../../src/server.js";
import { createManagementUiModule } from "../../src/management-ui/module.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function fixture() {
  const repository = new InMemoryReleaseTestingRepository();
  const accounts = new InMemorySecurityRepository();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }), accounts, () => repository.listPersonnel());
  const now = new Date().toISOString();
  await repository.savePersonnel([{ id: "zhang", userId: "dd-zhang", name: "张三", department: "测试部", enabled: true, createdAt: now, updatedAt: now }]);
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(repository)]).setAuthenticator(security);
  await app.initialize();
  const member = newAuthUser({ username: "member", displayName: "普通人员", passwordHash: hashPassword("test-password-123"), roles: ["member"], active: true });
  await accounts.saveUser(member);
  await accounts.saveUser(newAuthUser({ username: "admin", displayName: "管理员", passwordHash: hashPassword("test-password-123"), roles: ["admin"], active: true }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  return { base, page, context, security, accounts, member, repository, async close() { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
}
async function login(page: Page, username: string, password = "test-password-123") {
  await page.getByLabel("账号", { exact: true }).fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.locator("#app-shell").waitFor();
}


async function populate(f: Awaited<ReturnType<typeof fixture>>) {
  const now = new Date().toISOString();
  await f.repository.savePersonnel([
    { id: "zhang", userId: "dd-zhang", name: "张三", department: "测试部", position: "测试工程师", enabled: true, createdAt: now, updatedAt: now },
    { id: "same-name", userId: "dd-other", name: "张三", department: "研发部", enabled: true, createdAt: now, updatedAt: now },
    ...Array.from({ length: 21 }, (_, i) => ({ id: `person-${i}`, userId: `dd-${i}`, name: `成员${String(i + 1).padStart(2, "0")}`, department: i % 2 ? "测试部" : "研发部", position: "平台测试工程师", enabled: true, createdAt: now, updatedAt: now })),
  ]);
  await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang", displayName: "张三" });
  await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
  await login(f.page, "root");
  await f.page.locator("#settings-personnel > summary").click();
  await f.page.waitForFunction(() => document.querySelector("#settings-personnel-title + p")?.textContent?.includes("3 个账号"));
}

it("paginates merged identities, keeps system accounts and never joins people by name", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await populate(f);
    const rows = f.page.locator("[data-personnel-entry]");
    assert.equal(await rows.count(), 10);
    const ids: string[] = [];
    const next = f.page.getByRole("button", { name: "人员下一页" });
    for (let page = 1; page <= 3; page++) {
      await next.scrollIntoViewIfNeeded();
      const before = await f.page.locator(".personnel-pagination").evaluate(node => { const r = node.getBoundingClientRect(); return { top: r.top, scroll: scrollY, height: document.querySelector(".personnel-table-frame")!.getBoundingClientRect().height }; });
      ids.push(...await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-personnel-entry")!)));
      if (page < 3) {
        await next.click();
        assert.deepEqual(await f.page.locator(".personnel-pagination").evaluate(node => { const r = node.getBoundingClientRect(); return { top: r.top, scroll: scrollY, height: document.querySelector(".personnel-table-frame")!.getBoundingClientRect().height }; }), before, "pagination must not jump when row counts change");
      }
    }
    assert.equal(ids.length, 25); assert.equal(new Set(ids).size, 25);
    assert.equal(ids.filter(id => id.startsWith("account:")).length, 2, "unbound root and admin accounts remain manageable");
    assert.equal(await next.isDisabled(), true);
    const current = await rows.first().getAttribute("data-personnel-entry");
    await rows.first().getByRole("button").click();
    const scroll = await f.page.evaluate(() => scrollY);
    await f.page.keyboard.press("Escape");
    assert.equal(await rows.first().getAttribute("data-personnel-entry"), current);
    assert.equal(await f.page.evaluate(() => scrollY), scroll);
    await f.page.locator("#personnel-search").fill("zhangsan");
    assert.equal(await rows.count(), 2);
    assert.equal(await f.page.locator('[data-personnel-entry][data-account-created="true"]').count(), 1);
    await f.page.locator("#personnel-account-filter-select > button").click();
    await f.page.getByRole("option", { name: "未创建", exact: true }).click();
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.first().getAttribute("data-personnel-entry"), "person:same-name");
    await f.page.getByRole("tab", { name: "权限分组", exact: true }).click();
    await f.page.getByRole("tab", { name: "人员与账号", exact: true }).click();
    assert.equal(await f.page.locator("#personnel-search").inputValue(), "zhangsan");
    assert.equal(await rows.count(), 1);
  } finally { await f.close(); }
});

it("saves roles explicitly, preserves failed drafts and enforces the last superadmin constraint", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await populate(f);
    await f.page.locator("#personnel-search").fill("zhangsan");
    await f.page.locator('[data-personnel-entry="person:zhang"]').getByRole("button").click();
    const role = f.page.locator(`#role-${f.member.id}-select > button`);
    await role.click(); await f.page.getByRole("option", { name: "管理员", exact: true }).click();
    assert.deepEqual((await f.accounts.findUser(f.member.id))!.roles, ["member"]);
    await f.page.keyboard.press("Escape");
    await f.page.locator("#confirm-cancel").click();
    assert.equal(await role.innerText(), "管理员");
    await f.page.route("**/api/v1/auth/users/*/roles", route => route.fulfill({ status: 503, json: { error: "暂时无法保存" } }));
    await f.page.getByRole("button", { name: "保存角色", exact: true }).click();
    await f.page.getByRole("alert").filter({ hasText: "暂时无法保存" }).waitFor();
    assert.equal(await role.innerText(), "管理员");
    assert.deepEqual((await f.accounts.findUser(f.member.id))!.roles, ["member"]);
    await f.page.unroute("**/api/v1/auth/users/*/roles");
    await Promise.all([f.page.waitForResponse(r => r.url().endsWith("/roles") && r.status() === 200), f.page.getByRole("button", { name: "保存角色", exact: true }).click()]);
    await f.page.getByRole("button", { name: "保存角色", exact: true }).waitFor();
    await f.page.keyboard.press("Escape");
    await f.page.locator("#personnel-manage-dialog").waitFor({ state: "detached" });
    assert.deepEqual((await f.accounts.findUser(f.member.id))!.roles, ["admin"]);
    assert.equal(await f.page.locator("#personnel-search").inputValue(), "zhangsan");
    await f.page.locator("#personnel-search").fill("root");
    await f.page.getByRole("button", { name: "管理 root", exact: true }).click();
    assert.equal(await f.page.getByRole("button", { name: /重置 .* 的密码/ }).count(), 0);
    const root = (await f.security.listUsers()).find(user => user.username === "root")!;
    await f.page.locator(`#role-${root.id}-select > button`).click();
    await f.page.getByRole("option", { name: "管理员", exact: true }).click();
    const [response] = await Promise.all([f.page.waitForResponse(r => r.url().endsWith("/roles")), f.page.getByRole("button", { name: "保存角色", exact: true }).click()]);
    assert.equal(response.ok(), false);
    assert.deepEqual((await f.accounts.findUser(root.id))!.roles, ["super_admin"]);
  } finally { await f.close(); }
});

it("keeps filters aligned and the drawer contained across sizes and all themes", { skip: !executablePath }, async () => {
  const f = await fixture();
  const errors: string[] = []; f.page.on("pageerror", error => errors.push(error.message));
  try {
    await populate(f);
    await mkdir(".artifacts/people", { recursive: true });
    for (const width of [1440, 768, 390, 320]) {
      await f.page.setViewportSize({ width, height: width === 320 ? 568 : 1000 });
      await f.page.locator("#personnel-search").scrollIntoViewIfNeeded();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const boxes = await f.page.locator("#personnel-search, .personnel-filters .custom-select-trigger").evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { top: r.top, height: r.height, left: r.left, right: r.right }; }));
      assert(boxes.every(box => box.height === 44 && box.left >= 0 && box.right <= width), JSON.stringify({ width, boxes }));
      assert.equal(boxes[0]!.top, boxes[1]!.top);
      if (width === 1440) assert(boxes.every(box => box.top === boxes[0]!.top));
      await f.page.screenshot({ path: `.artifacts/people/directory-${width}.png`, fullPage: true });
      await f.page.locator("[data-personnel-entry]").first().getByRole("button").click();
      const drawer = f.page.locator(".personnel-drawer");
      const baseline = await drawer.boundingBox(); assert(baseline);
      assert(baseline.x >= 0 && baseline.y >= 0 && baseline.x + baseline.width <= width);
      assert(baseline.y + baseline.height <= (width === 320 ? 568 : 1000));
      const { THEMES } = await import("../../src/management-ui/themes.js");
      for (const theme of THEMES) {
        await f.page.evaluate(id => { document.documentElement.dataset.theme = id; }, theme.id);
        assert.deepEqual(await drawer.boundingBox(), baseline, "theme changes must not move the drawer");
        assert(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth));
        await f.page.screenshot({ path: `.artifacts/people/drawer-${width}-${theme.id}.png` });
      }
      const footer = await f.page.locator(".personnel-drawer-footer").boundingBox();
      const body = await f.page.locator(".personnel-drawer-body").boundingBox();
      assert(footer && body && body.y + body.height <= footer.y + 1);
      await f.page.keyboard.press("Escape");
    }
    assert.deepEqual(errors, []);
  } finally { await f.close(); }
});

it("clamps the last page after archiving and keeps that page when a new person is added", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const now = new Date().toISOString();
    await f.repository.savePersonnel(Array.from({ length: 21 }, (_, i) => ({ id: `person-${i}`, userId: `dd-${i}`, name: `成员${String(i).padStart(2, "0")}`, enabled: true, createdAt: now, updatedAt: now })));
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" }); await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.waitForFunction(() => document.querySelector("#settings-personnel-title + p")?.textContent?.includes("3 个账号"));
    await f.page.locator("#personnel-account-filter-select > button").click();
    await f.page.getByRole("option", { name: "未创建", exact: true }).click();
    await f.page.getByRole("button", { name: "人员下一页" }).click();
    await f.page.getByRole("button", { name: "人员下一页" }).click();
    const last = f.page.locator("[data-personnel-entry]"); assert.equal(await last.count(), 1);
    await last.getByRole("button").click();
    await f.page.getByRole("button", { name: /^归档人员 / }).click();
    await f.page.locator("#confirm-accept").click();
    await f.page.locator("#personnel-manage-dialog").waitFor({ state: "detached" });
    await f.page.waitForFunction(() => document.querySelector(".personnel-pagination nav > span")?.textContent === "2 / 2");
    assert.equal(await f.page.locator("[data-personnel-entry]").count(), 10);
    assert.equal((await f.repository.listPersonnel()).filter(person => person.archivedAt).length, 1);
    await f.repository.savePersonnel([...(await f.repository.listPersonnel()), { id: "new-person", userId: "new-user", name: "新加入人员", enabled: true, createdAt: now, updatedAt: now }]);
    await f.page.locator("#refresh").click();
    await f.page.waitForFunction(() => document.querySelector(".personnel-pagination nav > span")?.textContent === "2 / 3");
  } finally { await f.close(); }
});

it("does not create duplicate accounts while identity loading fails and recovers on retry", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.route("**/api/v1/auth/users", route => route.fulfill({ status: 503, json: { error: "读取失败" } }));
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" }); await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("alert").filter({ hasText: "账号读取失败" }).waitFor();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    assert.equal(await f.page.getByRole("button", { name: "为 张三 创建账号" }).isDisabled(), true);
    await f.page.keyboard.press("Escape");
    await f.page.unroute("**/api/v1/auth/users");
    await f.page.getByRole("button", { name: "重新读取账号", exact: true }).click();
    await f.page.getByRole("button", { name: "管理 root", exact: true }).waitFor();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    assert.equal(await f.page.getByRole("button", { name: "为 张三 创建账号" }).isEnabled(), true);
  } finally { await f.close(); }
});

it("locks every settings section for admins and grants settings to super admins", { skip: !executablePath }, async () => {
  const f = await fixture();
  const identityReads: string[] = [];
  try {
    f.page.on("request", request => { if (/\/auth\/(users|groups)$/.test(request.url())) identityReads.push(request.url()); });
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" }); await login(f.page, "admin");
    await f.page.getByText("仅超级管理员可访问和修改设置。", { exact: true }).waitFor();
    assert.equal(await f.page.locator("#settings-platform, #settings-compatibility").count(), 0);
    assert.equal(await f.page.locator("#settings-personnel").count(), 0);
    assert.equal(await f.page.getByRole("tab", { name: "权限分组", exact: true }).count(), 0);
    assert.equal(await f.page.locator("#personnel-account-filter-select").count(), 0);
    assert.equal(await f.page.getByRole("button", { name: "管理 张三", exact: true }).count(), 0);
    assert.equal(await f.page.getByRole("button", { name: /创建账号|重置.*密码|保存角色/ }).count(), 0);
    assert.equal(await f.page.locator("#personnel-sync, #personnel-add").count(), 0);
    assert.deepEqual(identityReads, []);
    await f.page.getByRole("button", { name: /^账号菜单：/ }).click();
    await f.page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).waitFor();
    assert.equal(await f.page.getByRole("tab", { name: "权限分组", exact: true }).isVisible(), true);
  } finally { await f.close(); }
});
