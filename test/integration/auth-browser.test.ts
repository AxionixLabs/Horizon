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
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { SecurityService } from "../../src/security/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function fixture() {
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }));
  const repository = new InMemoryReleaseTestingRepository(), tasks = new ReleaseTestingService(repository);
  await tasks.saveTargets([{ id: "home-ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true }]);
  const project = (await tasks.board()).projects[0]!;
  await tasks.createCandidate({ projectId: project.id, title: "权限验证任务", owner: "测试人员", linkedTargets: ["home-ios"] });
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(repository)]).setAuthenticator(security);
  await app.initialize();
  const member = await security.createUser({ username: "member", displayName: "普通人员", password: "test-password-123", roles: ["member"] });
  await security.createUser({ username: "admin", displayName: "管理员", password: "test-password-123", roles: ["admin"] });
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const base = await listenForBrowser(server);
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  return { base, page, context, security, member, async close() { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
}
async function login(page: Page, username: string) {
  await page.getByLabel("账号", { exact: true }).fill(username);
  await page.getByLabel("密码", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.locator("#app-shell").waitFor();
}

it("uses real login cookies, locks member controls and clears the workspace across logout", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    assert.equal(await f.page.locator("#app-shell").count(), 0);
    await login(f.page, "member");
    await f.page.locator("[data-task-open]").first().waitFor();
    assert.equal(await f.page.locator("#new-candidate").isDisabled(), true);
    assert.equal(await f.page.locator('.platform-sidebar a[href="#settings"].is-locked').count(), 1);
    assert.equal(await f.page.locator('.platform-sidebar a[href="#weekly"].is-locked').count(), 1);
    assert.equal(await f.page.locator('.task-sort-handle[draggable="true"]').count(), 0);
    await f.page.locator("[data-task-open]").first().click();
    assert.equal(await f.page.locator("#task-progress-select > button").isDisabled(), true);
    assert.equal(await f.page.getByRole("button", { name: "删除任务", exact: true }).count(), 0);
    await f.page.locator(".detail-close").click();
    await f.page.evaluate(() => { location.hash = "settings"; });
    await f.page.getByText("数据设置暂不可用", { exact: true }).waitFor();
    assert.equal(await f.page.locator("#settings-workspace").count(), 0);
    await f.page.getByRole("button", { name: "退出登录" }).click();
    await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
    assert.equal(await f.page.locator(".task-card").count(), 0);
    await login(f.page, "admin");
    await f.page.locator("#settings-platform").waitFor();
    assert.equal(await f.page.locator("#settings-access").count(), 0);
    assert.equal(await f.page.locator('.platform-sidebar a[href="#weekly"].is-locked').count(), 1);
    assert.equal(await f.page.locator("#new-candidate").isEnabled(), true);
  } finally { await f.close(); }
});

it("edits a custom permission group with the shared controls and keeps narrow layouts contained", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await mkdir(".artifacts/auth", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/auth/login.png" });
    await login(f.page, "root");
    await f.page.locator("#settings-access > summary").click();
    await f.page.getByLabel("分组名称", { exact: true }).fill("日报阅读组");
    await f.page.getByRole("button", { name: "新增分组", exact: true }).click();
    await f.page.locator(".group-card").waitFor();
    const group = (await f.security.listGroups())[0]!;
    await f.page.locator(`#group-members-${group.id}-select > button`).click();
    await f.page.getByRole("option", { name: "普通人员 · member", exact: true }).click();
    await f.page.keyboard.press("Escape");
    await f.page.locator(`#group-permissions-${group.id}-select > button`).click();
    await f.page.getByRole("option", { name: "智能周报访问", exact: true }).click();
    await f.page.keyboard.press("Escape");
    await Promise.all([f.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/groups/${group.id}`)), f.page.getByRole("button", { name: "保存分组" }).click()]);
    const saved = (await f.security.listGroups())[0]!;
    assert.deepEqual(saved.memberIds, [f.member.id]);
    assert.deepEqual(saved.permissions, ["weekly-report:read"]);
    for (const width of [1440, 390]) {
      await f.page.setViewportSize({ width, height: 1000 });
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await f.page.screenshot({ path: `.artifacts/auth/access-${width}.png`, fullPage: true });
    }
  } finally { await f.close(); }
});

it("never opens the workspace when authentication discovery fails", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    let boardReads = 0;
    f.page.on("request", request => { if (request.url().endsWith("/api/v1/management/board")) boardReads++; });
    await f.page.route("**/api/v1/auth/me", route => route.fulfill({ status: 503, json: { error: "unavailable" } }));
    await f.page.goto(f.base + "/management#settings");
    await f.page.getByRole("heading", { name: "无法验证登录状态" }).waitFor();
    assert.equal(boardReads, 0);
    assert.equal(await f.page.locator("#app-shell").count(), 0);
    await f.page.unroute("**/api/v1/auth/me");
    await f.page.getByRole("button", { name: "重试", exact: true }).click();
    await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
    assert.equal(boardReads, 0);
  } finally { await f.close(); }
});
