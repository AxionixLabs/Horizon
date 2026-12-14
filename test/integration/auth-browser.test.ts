import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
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
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import { createPlantModule } from "../../src/plants/module.js";
import { InMemoryPlantRepository } from "../../src/plants/repository.js";
import { newPlant } from "../../src/plants/model.js";
import { listenForBrowser } from "../helpers/browser-server.js";

const executablePath = [chromium.executablePath(), "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
async function fixture(insecureOrigin = false) {
  const repository = new InMemoryReleaseTestingRepository(), tasks = new ReleaseTestingService(repository);
  const accounts = new InMemorySecurityRepository();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: "test-password-123" }), accounts, () => repository.listPersonnel());
  const now = new Date().toISOString();
  await repository.savePersonnel([{ id: "zhang", userId: "dd-zhang", name: "张三", department: "测试部", enabled: true, createdAt: now, updatedAt: now }]);
  await tasks.saveTargets([{ id: "home-ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true }, { id: "home-android", name: "Neewer Home", kind: "app", platform: "android", enabled: true }]);
  const project = (await tasks.board()).projects[0]!;
  const task = await tasks.createCandidate({ projectId: project.id, title: "权限验证任务", owner: "测试人员", linkedTargets: ["home-ios", "home-android"] });
  const plants = new InMemoryPlantRepository();
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(repository), createPlantModule(plants)]).setAuthenticator(security);
  await app.initialize();
  const member = newAuthUser({ username: "member", displayName: "普通人员", passwordHash: hashPassword("test-password-123"), roles: ["member"], active: true });
  await accounts.saveUser(member);
  await accounts.saveUser(newAuthUser({ username: "admin", displayName: "管理员", passwordHash: hashPassword("test-password-123"), roles: ["admin"], active: true }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app);
  const address = await listenForBrowser(server);
  const base = insecureOrigin ? address.replace("127.0.0.1", "platform.test") : address;
  const browser = await chromium.launch({ headless: true, executablePath, args: insecureOrigin ? ["--host-resolver-rules=MAP platform.test 127.0.0.1", "--no-proxy-server"] : [] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  return { base, page, context, security, accounts, member, tasks, task, repository, plants, async close() { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
}
async function login(page: Page, username: string, password = "test-password-123") {
  await page.getByLabel("账号", { exact: true }).fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.locator("#app-shell").waitFor();
}

async function accountAction(page: Page, name: string) {
  await page.getByRole("button", { name: /^账号菜单：/ }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

it("persists a role promoted in personnel settings across reload and login and permits creating a task", { skip: !executablePath }, async () => {
  const f = await fixture();
  const memberContext = await f.context.browser()!.newContext();
  try {
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang" });
    const memberPage = await memberContext.newPage();
    await memberPage.goto(f.base + "/management#tasks");
    await login(memberPage, "member");
    await memberPage.locator("#refresh").waitFor();
    assert.equal(await memberPage.locator("#new-candidate").count(), 0);
    await f.page.goto(f.base + "/management#settings");
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    await f.page.locator(`#role-${f.member.id}-select > button`).click();
    await f.page.getByRole("option", { name: "管理员", exact: true }).click();
    const [saved] = await Promise.all([
      f.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/users/${f.member.id}/roles`)),
      f.page.getByRole("button", { name: "保存角色", exact: true }).click(),
    ]);
    assert.equal(saved.status(), 200);
    assert.deepEqual((await f.accounts.findUser(f.member.id))?.roles, ["admin"]);
    await memberPage.reload();
    await memberPage.locator("#new-candidate").waitFor();
    assert.equal(await memberPage.locator(".platform-account-copy small").innerText(), "管理员");
    await accountAction(memberPage, "退出登录");
    await login(memberPage, "member");
    await memberPage.locator("#new-candidate").click();
    await memberPage.locator("#project-id-select > button").click();
    await memberPage.locator("#project-id-select [role=option]").first().click();
    await memberPage.locator("#candidate-title").fill("提权后创建的任务");
    const [created] = await Promise.all([
      memberPage.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/management/tasks")),
      memberPage.getByRole("button", { name: "创建任务", exact: true }).click(),
    ]);
    assert.equal(created.status(), 201);
  } finally { await memberContext.close(); await f.close(); }
});

for (const [committed, readable] of [[true, true], [false, true], [true, false]]) it(`reconciles an interrupted role save without repeating the write (committed: ${committed}, readable: ${readable})`, { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang" });
    await f.page.goto(f.base + "/management#settings");
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    await f.page.locator(`#role-${f.member.id}-select > button`).click();
    await f.page.getByRole("option", { name: "管理员", exact: true }).click();
    let writes = 0;
    await f.page.route(`**/auth/users/${f.member.id}/roles`, async route => {
      writes++;
      if (committed) assert.equal((await route.fetch()).status(), 200);
      await route.abort("connectionreset");
    });
    if (!readable) await f.page.route("**/api/v1/auth/users", route => route.fulfill({ status: 503, json: { error: "temporary outage" } }));
    const verified = f.page.waitForResponse(response => response.url().endsWith("/auth/users") && response.request().method() === "GET");
    await f.page.getByRole("button", { name: "保存角色", exact: true }).click();
    await verified;
    await f.page.waitForFunction(() => document.querySelector(".personnel-account-actions button")?.getAttribute("aria-busy") === "false");
    assert.equal(writes, 1);
    assert.deepEqual((await f.accounts.findUser(f.member.id))?.roles, [committed ? "admin" : "member"]);
    assert.equal(await f.page.getByRole("button", { name: "保存角色", exact: true }).isDisabled(), Boolean(committed && readable));
    const row = f.page.locator('[data-personnel-entry="person:zhang"] .personnel-role-cell');
    assert.equal(await row.innerText(), committed && readable ? "管理员" : "成员");
    assert.equal(await f.page.getByText("角色已更新。", { exact: true }).count(), committed && readable ? 1 : 0);
    if (!readable) assert.equal(await f.page.getByText("保存结果未确认，请刷新账号后核对。", { exact: true }).count(), 1);
  } finally { await f.close(); }
});

it("synchronizes live roles and group grants while preserving drafts during refresh and network interruptions", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const page = f.page;
    await page.clock.install();
    await page.goto(f.base + "/management#tasks");
    await login(page, "member");
    await page.locator("#refresh").waitFor();
    await page.clock.fastForward(1000);
    await f.security.updateUserRoles(f.member.id, ["admin"]);
    await page.clock.fastForward(16000);
    await page.locator("#new-candidate").waitFor();
    assert.equal(await page.locator(".platform-account-copy small").innerText(), "管理员");
    await page.locator("#new-candidate").click();
    await page.locator("#project-id-select > button").click();
    await page.locator("#project-id-select [role=option]").first().click();
    await page.locator("#candidate-title").fill("保留我的草稿");
    const group = await f.security.createGroup("权限同步验证", "", ["plants:read", "task:reorder"]);
    await f.security.updateGroup(group.id, { memberIds: [f.member.id] });
    await page.clock.fastForward(16000);
    await page.locator('.platform-sidebar a[href="#plants"]').waitFor();
    assert.equal(await page.locator("#candidate-title").inputValue(), "保留我的草稿");
    await page.route("**/api/v1/auth/me", route => route.fulfill({ status: 503, json: { error: "temporary outage" } }));
    const failedRead = page.waitForResponse(response => response.url().endsWith("/auth/me") && response.status() === 503);
    await page.clock.fastForward(16000); await failedRead;
    assert.equal(await page.locator("#candidate-title").inputValue(), "保留我的草稿");
    assert.equal(await page.locator("#app-shell").count(), 1);
    await page.unroute("**/api/v1/auth/me");
    await f.security.updateGroup(group.id, { memberIds: [] });
    await f.security.updateUserRoles(f.member.id, ["member"]);
    const denied = page.waitForResponse(response => response.url().endsWith("/management/tasks") && response.request().method() === "POST");
    await page.getByRole("button", { name: "创建任务", exact: true }).click();
    assert.equal((await denied).status(), 403);
    await page.clock.fastForward(1000);
    await page.locator("#modal").waitFor({ state: "detached" });
    assert.equal(await page.locator("#new-candidate").count(), 0);
    assert.equal(await page.locator('.platform-sidebar a[href="#plants"]').count(), 0);
    assert.equal(await page.locator(".platform-account-copy small").innerText(), "成员");
    await f.security.updateUserRoles(f.member.id, ["admin"]);
    const reread = page.waitForResponse(response => response.url().endsWith("/auth/me"));
    await page.locator("#refresh").click(); await reread;
    await page.locator("#new-candidate").waitFor();
    assert.equal(await page.locator("#modal").count(), 0, "a revoked modal never reopens on a later promotion");
  } finally { await f.close(); }
});

it("creates without personnel and locks unassigned task controls until an administrator assigns the owner", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const personnel = await f.repository.listPersonnel();
    await f.repository.deleteCandidate(f.task.id);
    await f.repository.savePersonnel([]);
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang" });
    await f.page.goto(f.base + "/management#tasks");
    await login(f.page, "admin");
    await f.page.locator("#new-candidate").click();
    await f.page.locator("#project-id-select .custom-select-trigger").click();
    await f.page.locator("#project-id-select [data-value]").first().click();
    await f.page.locator("#candidate-title").fill("先建任务后分配");
    assert.equal(await f.page.locator("#candidate-owner").inputValue(), "");
    assert.equal(await f.page.locator("#candidate-owner-select > button").getAttribute("aria-required"), null);
    await mkdir(".artifacts/unassigned-task", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/unassigned-task/new-task.png" });
    const [created] = await Promise.all([
      f.page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/management/tasks")),
      f.page.getByRole("button", { name: "创建任务", exact: true }).click(),
    ]);
    assert.equal(created.status(), 201);
    const task = await created.json() as { id: string };
    const card = f.page.locator(`[data-task-id="${task.id}"]`);
    await card.waitFor();
    assert.equal(await card.locator(".task-card-owner strong").innerText(), "待分配");
    await f.repository.savePersonnel(personnel);
    await prepareTaskStage(f.tasks, task.id, { progress: "test-running" });
    await accountAction(f.page, "退出登录");
    await login(f.page, "member");
    await card.locator("[data-task-open]").click();
    await f.page.locator('[data-detail-platform="home-ios"]').click();
    assert.equal(await f.page.locator("#task-progress-status-select > button").isDisabled(), true);
    assert.equal(await f.page.getByRole("spinbutton", { name: "进度比例" }).isDisabled(), true);
    assert.equal(await f.page.getByRole("button", { name: "进度减少 1%", exact: true }).isDisabled(), true);
    assert.equal(await f.page.getByRole("button", { name: "进度增加 1%", exact: true }).isDisabled(), true);
    assert.equal(await f.page.locator("#advance-stage").isDisabled(), true);
    assert.equal(await f.page.locator("#detail-owner-select .custom-select-trigger").getAttribute("aria-invalid"), "true");
    assert.equal(await f.page.locator(".detail-update .task-status-trigger").count(), 0);
    await f.page.screenshot({ path: ".artifacts/unassigned-task/member-locked.png" });
    await f.page.locator(".detail-close").click();
    await accountAction(f.page, "退出登录");
    await login(f.page, "admin");
    await f.page.getByRole("button", { name: /^待我处理/ }).click();
    await card.waitFor();
    await f.page.locator("#task-filter-owner-select > button").click();
    await Promise.all([
      f.page.waitForResponse(response => response.url().includes("/management/board?") && response.url().includes("unassigned=true")),
      f.page.getByRole("option", { name: "未分配", exact: true }).click(),
    ]);
    await card.locator("[data-task-open]").click();
    await f.page.locator("#detail-owner-select > button").click();
    await f.page.getByRole("option", { name: /^张三/ }).click();
    const [saved] = await Promise.all([
      f.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/tasks/${task.id}`)),
      f.page.locator("#save-state").click(),
    ]);
    assert.equal(saved.status(), 200);
    await f.page.locator(".detail-close").click();
    await f.page.waitForFunction(() => document.querySelectorAll(".task-card").length === 0);
    await f.page.getByRole("button", { name: "清除筛选", exact: true }).click();
    await f.page.getByRole("button", { name: /^当前任务/ }).click();
    await accountAction(f.page, "退出登录");
    await login(f.page, "member");
    await card.locator("[data-task-open]").click();
    await f.page.locator('[data-detail-platform="home-ios"]').click();
    assert.equal(await f.page.locator("#task-progress-status-select > button").isEnabled(), true);
    assert.equal(await f.page.getByRole("spinbutton", { name: "进度比例" }).isEnabled(), true);
    assert.equal(await f.page.locator(".detail-people-editor").count(), 0);
  } finally { await f.close(); }
});

it("shows compact card settings to administrators and deletion only to super administrators", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#tasks");
    await mkdir(".artifacts/task-card-actions", { recursive: true });
    for (const username of ["admin", "root", "member"]) {
      await login(f.page, username);
      const card = f.page.locator(`[data-task-id="${f.task.id}"]`);
      await card.waitFor();
      assert.equal(await card.locator("[data-task-settings]").count(), username === "member" ? 0 : 1);
      assert.equal(await card.locator("[data-task-delete]").count(), username === "root" ? 1 : 0);
      assert.equal(await card.locator(".task-overview-link").count(), 0);
      const actions = card.locator(".task-card-actions");
      assert.equal(await actions.count(), username === "member" ? 0 : 1, "no empty action container for ordinary members");
      if (username !== "member") {
        const archive = card.getByRole("button", { name: /^归档任务：/ });
        assert.equal(await archive.count(), 1);
        assert.equal(await archive.getAttribute("aria-disabled"), "true", "unfinished tasks expose the archive action with a reason");
        const geometry = await actions.evaluate(element => {
          const box = element.getBoundingClientRect();
          const buttons = [...element.querySelectorAll(":scope > button")];
          const children = buttons.map(child => child.getBoundingClientRect());
          return { width: box.width, occupiedWidth: children.reduce((sum, child) => sum + child.width, 0), count: children.length,
            gaps: children.slice(1).map((child, index) => child.left - children[index]!.right), lastRight: box.right - children.at(-1)!.right,
            icons: buttons.filter(child => child.matches("[data-task-settings], [data-task-delete]")).map(child => child.getBoundingClientRect().width) };
        });
        assert.equal(geometry.count, username === "root" ? 3 : 2, "archive plus role-specific settings and deletion");
        assert.deepEqual(geometry.icons, username === "root" ? [28, 28] : [28]);
        assert.equal(geometry.width, geometry.occupiedWidth + (geometry.count - 1) * 4);
        assert.equal(geometry.lastRight, 0, "actions align right without reserved slots");
        assert(geometry.gaps.every(gap => gap === 4));
      }
      await card.screenshot({ path: `.artifacts/task-card-actions/card-${username}.png` });
      await card.locator("[data-task-open]").click();
      await f.page.locator("#evidence-modal").waitFor();
      assert.equal(await f.page.locator("#evidence-modal .detail-delete, #detail-settings-tab, #detail-more").count(), 0);
      await f.page.locator(".detail-close").click();
      await accountAction(f.page, "退出登录");
    }
    assert(await f.repository.findCandidate(f.task.id));
  } finally { await f.close(); }
});

it("lets the bound task owner edit per-platform percentages and advance completed platforms", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang" });
    await f.tasks.updateCandidate(f.task.id, { assignees: { ownerId: "zhang", supportIds: [], relatedIds: [] } });
    await prepareTaskStage(f.tasks, f.task.id, { progress: "test-running" });
    await f.page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    await login(f.page, "member");
    await f.page.locator('[data-platform-focus="home-ios"]').click();    await f.page.locator('[data-detail-platform="home-ios"]').click();
    const stage = f.page.locator("#task-progress-select > button"), status = f.page.locator("#task-progress-status-select > button");
    const number = f.page.getByRole("spinbutton", { name: "进度比例" }), slider = f.page.getByRole("slider", { name: "拖动进度比例" });
    const minus = f.page.getByRole("button", { name: "进度减少 1%", exact: true }), plus = f.page.getByRole("button", { name: "进度增加 1%", exact: true });
    const save = async () => {
      const [response] = await Promise.all([f.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/tasks/${f.task.id}`)), f.page.locator("#save-state").click()]);
      assert.equal(response.status(), 200);
      await f.page.locator("#save-state[disabled]").waitFor();
      return response.request().postDataJSON();
    };
    assert.equal(await stage.isDisabled(), true);
    assert.equal(await status.isEnabled(), true);
    const blockers = f.page.locator("#task-blockers");
    assert.equal(await blockers.isVisible(), false, "an empty explanation is hidden during normal testing");
    await status.click(); await f.page.getByRole("option", { name: "待修复", exact: true }).click();
    assert.equal(await blockers.isVisible(), true);
    assert.equal(await blockers.getAttribute("aria-required"), "false");
    await save();
    assert.deepEqual((await f.repository.findCandidate(f.task.id))!.targetProgress!["home-ios"]!.blockers, []);
    await status.click(); await f.page.getByRole("option", { name: "测试中", exact: true }).click();
    assert.equal(await blockers.isVisible(), false);
    assert.equal(await minus.isDisabled(), true, "zero cannot be decremented");
    const frame = () => f.page.locator(".detail-percent-control, .detail-percent-number, .detail-footer").evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
    }));
    const beforeEditing = await frame();
    await f.page.locator(".detail-percent-number > span").click();
    assert.equal(await number.evaluate(node => node === document.activeElement), true, "clicking the percent suffix focuses the input");
    await f.page.keyboard.type("98");
    assert.equal(await number.inputValue(), "98", "clicking selects the previous percentage for replacement");
    await number.press("Enter");
    await plus.click(); assert.equal(await number.inputValue(), "99");
    await plus.click(); assert.equal(await number.inputValue(), "100");
    assert.equal(await plus.isDisabled(), true);
    assert.equal(await f.page.locator("#task-progress-status").inputValue(), "completed");
    await minus.click(); assert.equal(await number.inputValue(), "99");
    assert.equal(await f.page.locator("#task-progress-status").inputValue(), "in-progress");
    assert.deepEqual(await frame(), beforeEditing, "input, step changes and completion never resize the control or footer");
    await number.fill(""); await number.press("Tab"); assert.equal(await number.inputValue(), "99");
    await number.fill("150"); await number.press("Enter"); assert.equal(await number.inputValue(), "100");
    await number.fill("-5"); await number.press("Enter"); assert.equal(await number.inputValue(), "0");
    assert.equal(await minus.isDisabled(), true);
    await number.fill("42.6"); await number.press("Enter"); assert.equal(await number.inputValue(), "43");
    await number.fill("79"); await plus.click();
    assert.equal(await slider.inputValue(), "80");
    await number.click();
    await mkdir(".artifacts/progress-control", { recursive: true });
    await f.page.locator("#evidence-modal").screenshot({ path: ".artifacts/progress-control/desktop.png" });
    await number.press("Enter");
    await f.page.evaluate(() => { document.documentElement.dataset.theme = "ocean"; });
    await f.page.locator(".detail-progress-section").screenshot({ path: ".artifacts/progress-control/dark.png" });
    await f.page.evaluate(() => { document.documentElement.dataset.theme = "blueprint"; });
    for (const width of [768, 390, 320]) {
      await f.page.setViewportSize({ width, height: 900 });
      await slider.scrollIntoViewIfNeeded();
      assert.equal(await f.page.locator(".detail-percent-control").evaluate(node => node.scrollWidth <= node.clientWidth), true, `${width}: progress control fits`);
      const row = await f.page.locator(".detail-percent-control").evaluate(node => [...node.children].map(child => child.getBoundingClientRect()));
      assert.equal(new Set(row.map(box => box.y)).size, 1, `${width}: buttons, range and number share one line`);
      if (width === 390) await f.page.locator(".detail-progress-section").screenshot({ path: ".artifacts/progress-control/mobile.png" });
    }
    await f.page.setViewportSize({ width: 1440, height: 1000 });
    const saved = await save();
    assert.deepEqual(Object.keys(saved).sort(), ["blockers", "expectedUpdatedAt", "progressPercent", "progressStatus", "requirement", "submissions", "targetId", "testing"]);
    assert.equal((await f.repository.findCandidate(f.task.id))!.targetProgress!["home-ios"]!.progressPercent, 80);
    await f.page.locator("#detail-execute-tab").click();
    await f.page.locator('[data-detail-platform="home-android"]').click();
    assert.equal(await number.inputValue(), "0");
    await f.page.locator("#detail-execute-tab").click();
    await f.page.locator('[data-detail-platform="home-ios"]').click();
    assert.equal(await number.inputValue(), "80");
    const bounds = await slider.boundingBox(); assert(bounds);
    await f.page.mouse.move(bounds.x + 7 + (bounds.width - 14) * .8, bounds.y + bounds.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(bounds.x + 7 + (bounds.width - 14) * .6, bounds.y + bounds.height / 2, { steps: 8 });
    await f.page.mouse.up();
    assert(Math.abs(Number(await number.inputValue()) - 60) <= 2);
    await slider.focus(); await f.page.keyboard.press("End");
    assert.equal(await number.inputValue(), "100");
    assert.equal(await f.page.locator("#task-progress-status").inputValue(), "completed");
    await number.fill("80");
    assert.equal(await f.page.locator("#task-progress-status").inputValue(), "in-progress");
    await status.click(); await f.page.getByRole("option", { name: "已完成", exact: true }).click();
    assert.equal(await number.inputValue(), "100");
    await save();
    assert.equal(await f.page.locator("#advance-stage").isEnabled(), true);
    await status.click(); await f.page.getByRole("option", { name: "已暂停", exact: true }).click();
    assert.equal(await number.inputValue(), "99");
    assert.equal(await blockers.isVisible(), true);
    assert.equal(await blockers.getAttribute("aria-required"), "true");
    await f.page.locator("#save-state").click();
    assert.match(await f.page.locator("#task-blockers-error").innerText(), /暂停状态必须填写/);
    assert.equal(await blockers.getAttribute("aria-invalid"), "true");
    assert.equal(await blockers.evaluate(node => node === document.activeElement), true);
    assert.equal(await f.page.locator("#detail-feedback").innerText(), "");
    await f.page.locator("#task-blockers").fill("支援插入需求");
    assert.equal(await f.page.locator("#task-blockers-error").innerText(), "");
    assert.equal(await blockers.getAttribute("aria-invalid"), null);
    await save();
    for (const width of [1440, 390]) {
      await f.page.setViewportSize({ width, height: 1000 });
      await number.scrollIntoViewIfNeeded();
      const boxes = await f.page.locator("#task-progress-select > button, #task-progress-status-select > button, .detail-percent-control").evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right, height: box.height }; }));
      assert(boxes.every(box => box.x >= 0 && box.right <= width));
      if (width === 1440) {
        assert.equal(boxes[0]!.y, boxes[1]!.y); assert.equal(boxes[1]!.y, boxes[2]!.y);
      } else {
        assert(boxes.every(box => box.x === boxes[0]!.x && box.right === boxes[0]!.right), "stacked mobile controls share their left and right edges");
        assert(boxes[0]!.y < boxes[1]!.y && boxes[1]!.y < boxes[2]!.y, "mobile controls follow the single-column summary layout");
      }
      assert(boxes.every(box => box.height === 40));
      const rangeBox = await slider.boundingBox(), numberBox = await number.boundingBox();
      assert(rangeBox && numberBox);
      const center = boxes[2]!.y + boxes[2]!.height / 2;
      assert.equal(rangeBox.y + rangeBox.height / 2, center);
      assert.equal(numberBox.y + numberBox.height / 2, center);
      await mkdir(".artifacts/progress", { recursive: true });
      await f.page.screenshot({ path: `.artifacts/progress/percent-${width}.png` });
    }
    await f.page.setViewportSize({ width: 1440, height: 1000 });
    await status.click(); await f.page.getByRole("option", { name: "测试中", exact: true }).click();
    assert.equal(await blockers.inputValue(), "支援插入需求", "resuming testing must retain the explanation");
    assert.equal(await blockers.isVisible(), true);
    await save();
    await f.page.locator("#detail-execute-tab").click();
    await f.page.locator('[data-detail-platform="home-android"]').click();
    assert.equal(await blockers.isVisible(), false, "explanations stay scoped to the selected platform");
    await f.page.locator("#detail-execute-tab").click();
    await f.page.locator('[data-detail-platform="home-ios"]').click();
    assert.equal(await blockers.inputValue(), "支援插入需求");
    await status.click(); await f.page.getByRole("option", { name: "已完成", exact: true }).click();
    assert.equal(await blockers.isVisible(), true);
    assert.equal(await blockers.inputValue(), "支援插入需求");
    await blockers.fill("");
    assert.equal(await blockers.isVisible(), false);
    await save();
    assert.deepEqual((await f.repository.findCandidate(f.task.id))!.targetProgress!["home-ios"]!.blockers, []);
    await f.page.locator(".detail-close").click();
    await accountAction(f.page, "退出登录");
    await login(f.page, "admin");
    await f.page.locator('[data-platform-focus="home-ios"]').click();    await f.page.locator('[data-detail-platform="home-ios"]').click();
    assert.equal(await stage.isEnabled(), false);
    assert.equal(await status.isEnabled(), true);
    assert.equal(await blockers.isVisible(), false, "explicitly cleared explanations remain hidden after reopening");
  } finally { await f.close(); }
});

it("distinguishes the signed-in roles and keeps account menus stable across themes, sizes and keyboard use", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const root = (await f.accounts.listUsers()).find(user => user.username === "root")!;
    await f.accounts.saveUser({ ...root, displayName: "跨平台质量管理测试负责人" });
    await mkdir(".artifacts/auth", { recursive: true });
    await f.page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    const iconPaths = new Set<string | null>();
    for (const [username, role, label] of [["root", "super_admin", "超级管理员"], ["admin", "admin", "管理员"], ["member", "member", "成员"]]) {
      await login(f.page, username!);
      await f.page.locator("[data-task-open]").first().waitFor();
      const trigger = f.page.getByRole("button", { name: /^账号菜单：/ });
      assert((await trigger.getAttribute("aria-label"))?.endsWith(`，${label}`));
      iconPaths.add(await trigger.locator(`[data-role="${role}"] path`).getAttribute("d"));
      await trigger.focus();
      await f.page.keyboard.press("ArrowUp");
      assert.equal(await f.page.getByRole("menuitem", { name: "退出登录" }).evaluate(node => node === document.activeElement), true);
      await f.page.keyboard.press("ArrowDown");
      assert.equal(await f.page.getByRole("menuitem", { name: "修改密码" }).evaluate(node => node === document.activeElement), true);
      await f.page.keyboard.press("Escape");
      assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
      await trigger.click();
      await f.page.screenshot({ path: `.artifacts/auth/account-${role}.png` });
      await f.page.locator(".platform-breadcrumb").click();
      assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      if (username === "root") {
        for (const width of [1440, 1024, 768, 390, 320]) {
          await f.page.setViewportSize({ width, height: 1000 });
          if (width > 720 && await f.page.locator("#app-shell.is-collapsed").count()) await f.page.locator(".platform-sidebar-toggle").click();
          await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const before = await f.page.locator(".platform-topbar").boundingBox();
          await trigger.click();
          const menu = f.page.getByRole("menu", { name: "账号操作" });
          const box = await menu.boundingBox();
          assert(box && box.x >= 0 && box.x + box.width <= width, `menu at ${width}`);
          assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `page at ${width}`);
          assert.deepEqual(await f.page.locator(".platform-topbar").boundingBox(), before, `no menu layout shift at ${width}`);
          if (width === 390) await f.page.screenshot({ path: ".artifacts/auth/account-mobile.png" });
          await f.page.keyboard.press("Escape");
        }
        await f.page.setViewportSize({ width: 1440, height: 1000 });
        const colors = new Set<string>();
        for (const theme of ["白昼蓝图", "暖纸青松", "深海微光", "墨夜琥珀"]) {
          await f.page.locator(".platform-theme > button").click();
          await f.page.getByRole("region", { name: "选择平台主题" }).getByRole("button", { name: theme, exact: true }).click();
          await trigger.click();
          colors.add(await f.page.getByRole("menu", { name: "账号操作" }).evaluate(node => getComputedStyle(node).backgroundColor));
          assert.equal(await f.page.locator(".platform-theme-panel").count(), 0);
          await f.page.keyboard.press("Escape");
        }
        assert.equal(colors.size, 4);
        await accountAction(f.page, "修改密码");
        await f.page.getByRole("button", { name: "取消", exact: true }).click();
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
      }
      await accountAction(f.page, "退出登录");
      await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
      assert.equal(await f.page.locator(".platform-account").count(), 0);
    }
    assert.equal(iconPaths.size, 3);
  } finally { await f.close(); }
});

it("keeps the workspace available when logout fails and allows retrying from the account menu", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    await login(f.page, "member");
    await f.page.route("**/api/v1/auth/logout", route => route.fulfill({ status: 503, json: { error: "unavailable" } }));
    await accountAction(f.page, "退出登录");
    await f.page.getByRole("alert").filter({ hasText: "退出失败，请重试。" }).waitFor();
    assert.equal(await f.page.locator("#app-shell").isVisible(), true);
    assert.equal(await f.page.getByRole("menuitem", { name: "退出登录" }).isEnabled(), true);
    await f.page.unroute("**/api/v1/auth/logout");
    await f.page.getByRole("menuitem", { name: "退出登录" }).click();
    await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
  } finally { await f.close(); }
});

it("locks data settings for members and administrators and unlocks them only for super administrators", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    let settingsReads = 0;
    f.page.on("request", request => { if (/\/api\/v1\/(auth\/(users|groups)|management\/(targets|compatibility-matrix|personnel))(?:\?|$)/.test(request.url())) settingsReads++; });
    await f.page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    assert.equal(await f.page.locator("#app-shell").count(), 0);
    await login(f.page, "member");
    await f.page.locator("[data-task-open]").first().waitFor();
    assert.equal(await f.page.locator("#new-candidate").count(), 0, "members must not see the create-task entry");
    assert.equal(await f.page.locator('.platform-sidebar a[href="#settings"].is-locked').count(), 1);
    assert.equal(await f.page.locator('.platform-sidebar a[href="#weekly"]').count(), 0);
    assert.equal(await f.page.locator('.task-sort-handle[draggable="true"]').count(), 0);
    await f.page.locator('[data-platform-focus="home-ios"]').click();    await f.page.locator('[data-detail-platform="home-ios"]').click();
    assert.equal(await f.page.locator("#task-progress-select > button").isDisabled(), true);
    assert.equal(await f.page.getByRole("button", { name: "删除任务", exact: true }).count(), 0);
    await f.page.locator(".detail-close").click();
    await f.page.evaluate(() => { location.hash = "settings"; });
    await f.page.getByText("数据设置暂不可用", { exact: true }).waitFor();
    assert.equal(await f.page.locator("#settings-workspace").count(), 0);
    await accountAction(f.page, "退出登录");
    await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
    assert.equal(await f.page.locator(".task-card").count(), 0);
    await login(f.page, "admin");
    await f.page.getByText("仅超级管理员可访问和修改设置。", { exact: true }).waitFor();
    assert.equal(await f.page.locator('.platform-sidebar a[href="#settings"].is-locked').getAttribute("aria-disabled"), "true");
    assert.equal(await f.page.locator("#settings-workspace").count(), 0);
    await f.page.reload({ waitUntil: "networkidle" });
    await f.page.getByText("数据设置暂不可用", { exact: true }).waitFor();
    assert.equal(await f.page.locator("#settings-workspace").count(), 0);
    assert.equal(settingsReads, 0, "locked settings must not mount or fetch configuration data");
    await mkdir(".artifacts/settings-permissions", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/settings-permissions/admin-locked.png" });
    assert.equal(await f.page.locator('.platform-sidebar a[href="#weekly"]').count(), 0);
    await f.page.getByRole("link", { name: "任务管理", exact: true }).click();
    await f.page.locator("[data-task-open]").first().waitFor();
    assert.equal(await f.page.locator("#new-candidate").isEnabled(), true);
    await accountAction(f.page, "退出登录");
    await login(f.page, "root");
    await f.page.locator('.platform-sidebar a[href="#settings"]').click();
    await f.page.locator("#settings-platform").waitFor();
    assert.equal(await f.page.locator("#settings-compatibility").count(), 1);
    assert.equal(await f.page.locator("#settings-personnel").count(), 1);
    assert.equal(await f.page.locator('.platform-sidebar a[href="#settings"].is-locked').count(), 0);
  } finally { await f.close(); }
});

it("hides restricted plant menus and shows an accessible access notice from the retained planet", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const errors: string[] = [], loaded: string[] = [];
    f.page.on("pageerror", error => errors.push(error.message));
    f.page.on("request", request => { if (/\/PlantsPage-[^/]+\.js/.test(request.url())) loaded.push(request.url()); });
    await f.page.goto(f.base + "/management#plants");
    await login(f.page, "member");
    await f.page.getByRole("heading", { name: "萤火之森暂不可用" }).waitFor();
    const link = f.page.locator('.platform-sidebar a[href="#plants"]');
    assert.equal(await link.count(), 0);
    assert.equal(await f.page.locator('[data-plant-forest]').count(), 0);
    assert.equal(loaded.length, 0, "direct links do not even load the locked module");
    await f.page.getByRole("link", { name: "平台总览", exact: true }).click();
    await f.page.locator(".platform-module-grid").waitFor();
    assert.equal(await f.page.locator(".module-plants").count(), 0);
    await f.page.getByRole("link", { name: "任务管理", exact: true }).click();
    await f.page.locator('#app-shell[data-view="tasks"]').waitFor();
    await f.page.getByRole("button", { name: "展开门头", exact: true }).click();
    const planet = f.page.locator('[data-node="module:plants"]'); await planet.waitFor();
    assert.equal(await planet.isEnabled(), true);
    assert.match(await planet.getAttribute("aria-label") ?? "", /未授权/);
    assert.equal(await planet.locator(".galaxy-planet-hit").evaluate(node => getComputedStyle(node, "::before").content), "none");
    await mkdir(".artifacts/plants-access", { recursive: true });
    await planet.scrollIntoViewIfNeeded();
    const bounds = await f.page.locator(".task-header-content").boundingBox(), scroll = await f.page.evaluate(() => scrollY);
    await planet.click();
    const notice = f.page.getByRole("dialog", { name: "萤火之森 未授权", exact: true }); await notice.waitFor();
    assert.deepEqual(await f.page.locator(".task-header-content").boundingBox(), bounds);
    assert.equal(await f.page.evaluate(() => scrollY), scroll);
    assert.equal(await notice.evaluate(node => getComputedStyle(node).animationName), "none");
    await f.page.screenshot({ path: ".artifacts/plants-access/denied-desktop.png" });
    await f.page.keyboard.press("Escape");
    assert.equal(await notice.count(), 0); assert.equal(await planet.evaluate(node => node === document.activeElement), true);
    await planet.press("Enter"); await notice.waitFor();
    await f.page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-node="module:plants"]')!.click());
    assert.equal(await notice.count(), 1, "repeated activation keeps one notice");
    await notice.getByRole("button", { name: "返回星图" }).click();
    await planet.click(); await notice.waitFor();
    await f.page.getByRole("button", { name: "收起门头", exact: true }).click();
    assert.equal(await notice.count(), 0);
    assert.equal(new URL(f.page.url()).hash, "#tasks");
    assert.equal(loaded.length, 0);

    await accountAction(f.page, "退出登录"); await login(f.page, "admin");
    assert.equal(await link.count(), 0, "administrator role alone cannot open plants");
    await f.page.evaluate(() => { location.hash = "plants"; });
    await f.page.getByRole("heading", { name: "萤火之森暂不可用" }).waitFor();
    await accountAction(f.page, "退出登录"); await login(f.page, "member");
    const group = await f.security.createGroup("萤火之森成员", "", ["plants:read"]);
    await f.security.updateGroup(group.id, { memberIds: [f.member.id] });
    await f.page.reload();
    await f.page.locator('[data-plant-forest]').waitFor();
    assert.equal(await link.getAttribute("aria-disabled"), null);
    await f.page.getByRole("link", { name: "返回任务管理", exact: true }).click();
    await f.page.getByRole("button", { name: "展开门头", exact: true }).click();
    await planet.waitFor(); assert.equal(await planet.isEnabled(), true);
    assert.equal(await planet.locator(".galaxy-planet-hit").evaluate(node => getComputedStyle(node, "::before").content), "none");
    await planet.click();
    await f.page.locator('[data-plant-forest]').waitFor();

    await f.security.updateGroup(group.id, { memberIds: [] });
    await f.page.reload();
    await f.page.getByRole("heading", { name: "萤火之森暂不可用" }).waitFor();
    assert.equal(await f.page.locator('[data-plant-forest]').count(), 0);
    await f.page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const mobile = await f.context.browser()!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce", storageState: await f.context.storageState() });
    const touch = await mobile.newPage();
    await touch.goto(f.base + "/management#tasks");
    await touch.getByRole("button", { name: "展开门头", exact: true }).tap();
    await touch.locator('[data-node="module:plants"]').tap();
    const mobileNotice = touch.getByRole("dialog", { name: "萤火之森 未授权", exact: true }); await mobileNotice.waitFor();
    const mobileBounds = await mobileNotice.boundingBox(); assert.ok(mobileBounds && mobileBounds.x >= 12 && mobileBounds.x + mobileBounds.width <= 378 && mobileBounds.y >= 0 && mobileBounds.y + mobileBounds.height <= 844);
    await touch.screenshot({ path: ".artifacts/plants-access/denied-mobile.png" });
    await mobileNotice.getByRole("button", { name: "返回星图" }).tap(); assert.equal(await mobileNotice.count(), 0);
    await mobile.close();
    await accountAction(f.page, "退出登录"); await login(f.page, "root");
    await f.page.locator('[data-plant-forest]').waitFor();
    assert.deepEqual(errors, []);
  } finally { await f.close(); }
});

it("preloads authorized planet pages during the pass animation, cancels late results and navigates once without a loading flash", { skip: !executablePath }, async () => {
  const f = await fixture();
  let release = () => {};
  try {
    await f.page.emulateMedia({ reducedMotion: "no-preference" });
    await f.page.goto(f.base + "/management#tasks"); await login(f.page, "root");
    await f.page.getByRole("button", { name: "展开门头", exact: true }).click();
    const planet = f.page.locator('[data-node="module:plants"]'); await planet.waitFor();
    const pending = new Promise<void>(resolve => { release = resolve; });
    let requested = () => {};
    const requestedPage = new Promise<void>(resolve => { requested = resolve; });
    await f.page.route("**/PlantsPage-*.js", async route => { requested(); await pending; await route.continue(); });
    await planet.click(); await requestedPage;
    const pass = f.page.getByRole("dialog", { name: "萤火之森 已授权", exact: true }); await pass.waitFor();
    await f.page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-node="module:plants"]')!.click());
    assert.equal(await pass.count(), 1);
    await f.page.waitForTimeout(900);
    assert.equal(new URL(f.page.url()).hash, "#tasks", "animation cannot navigate before the page is ready");
    await mkdir(".artifacts/plants-access", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/plants-access/authorized-desktop.png" });
    await pass.getByRole("button", { name: "取消", exact: true }).click();
    const loaded = f.page.waitForResponse(response => /\/PlantsPage-[^/]+\.js/.test(response.url())); release(); await loaded;
    await f.page.waitForTimeout(200);
    assert.equal(new URL(f.page.url()).hash, "#tasks", "a late preload result cannot reopen a cancelled entry");
    await f.page.evaluate(() => {
      const state = { navigations: 0, fallback: false }; (window as unknown as { accessTest: typeof state }).accessTest = state;
      window.addEventListener("hashchange", () => { if (location.hash === "#plants") state.navigations++; });
      new MutationObserver(() => { if (document.querySelector("#platform-content")?.textContent?.includes("正在载入萤火之森")) state.fallback = true; }).observe(document.body, { childList: true, subtree: true });
    });
    await planet.focus(); const started = Date.now(); await planet.press("Enter");
    await pass.waitFor();
    await f.page.locator('[data-plant-forest]').waitFor();
    assert.ok(Date.now() - started >= 600, "normal motion finishes the passage rather than jumping immediately");
    assert.deepEqual(await f.page.evaluate(() => (window as unknown as { accessTest: { navigations: number; fallback: boolean } }).accessTest), { navigations: 1, fallback: false });
    assert.equal(await pass.count(), 0);
  } finally { release(); await f.close(); }
});

it("keeps a failed module preload in the access panel without navigation or a stuck scene", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#tasks"); await login(f.page, "root");
    await f.page.getByRole("button", { name: "展开门头", exact: true }).click();
    await f.page.route("**/PlantsPage-*.js", route => route.abort("failed"));
    const planet = f.page.locator('[data-node="module:plants"]'); await planet.click();
    const notice = f.page.getByRole("dialog", { name: "萤火之森 暂时无法进入", exact: true }); await notice.waitFor();
    assert.equal(new URL(f.page.url()).hash, "#tasks");
    assert.equal(await notice.getByRole("button", { name: "重试", exact: true }).isEnabled(), true);
    await notice.getByRole("button", { name: "返回星图" }).click();
    assert.equal(await notice.count(), 0); assert.equal(await planet.evaluate(node => node === document.activeElement), true);
    assert.equal(await f.page.locator(".task-header-unavailable").count(), 0);
  } finally { await f.close(); }
});

it("adds only explicit extra group permissions with distinct removable names and stable narrow layouts", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const names = ["陈仕奇", "蒋芊", "肖强", "曾娜", "测试成员五", "测试成员六"];
    const members = names.map(name => newAuthUser({ username: name, displayName: name, passwordHash: f.member.passwordHash, roles: ["member"], active: true }));
    for (const member of members) await f.accounts.saveUser(member);
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await mkdir(".artifacts/auth", { recursive: true });
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("tab", { name: "权限分组", exact: true }).click();
    await f.page.getByLabel("分组名称", { exact: true }).fill("萤火之森");
    await f.page.getByRole("button", { name: "新增分组", exact: true }).click();
    await f.page.locator(".group-card").waitFor();
    const group = (await f.security.listGroups())[0]!;
    const picker = f.page.locator(`#group-members-${group.id}-select`);
    const control = picker.locator(".select-tag-control");
    const before = await control.boundingBox();
    await picker.getByRole("button", { name: /添加人员/ }).click();
    for (const member of members) {
      const item = picker.locator(`[role=option][data-value="${member.id}"]`);
      assert.equal(await item.locator(".select-option-copy > span").innerText(), member.displayName);
      assert.equal(await item.locator(".select-option-copy > small").innerText(), "成员");
      await item.click();
    }
    const distinctAccount = picker.locator(`[role=option][data-value="${f.member.id}"]`);
    assert.match(await distinctAccount.innerText(), /登录名：member/);
    await f.page.keyboard.press("Escape");
    assert.deepEqual(await picker.locator(".select-selected-tag > span").allTextContents(), names);
    assert.equal((await control.boundingBox())!.height, before!.height, "selecting more members does not grow the field");
    assert.equal(await f.page.getByRole("checkbox").count(), 2, "page access grants are expanded; other grants remain folded");
    await f.page.getByRole("checkbox", { name: "访问萤火之森", exact: true }).check();
    const save = async () => {
      await Promise.all([f.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/groups/${group.id}`)), f.page.getByRole("button", { name: "保存分组", exact: true }).click()]);
      await f.page.waitForFunction(() => document.querySelector('.group-card')?.getAttribute('aria-busy') === 'false');
      await f.page.getByRole("button", { name: "关闭提示", exact: true }).click();
    };
    await save();
    const saved = (await f.security.listGroups())[0]!;
    assert.deepEqual(saved.memberIds, members.map(member => member.id));
    assert.deepEqual(saved.permissions, ["plants:read"], "saving the group never adds unchecked grants");
    for (const width of [1440, 390]) {
      await f.page.setViewportSize({ width, height: 1000 });
      await f.page.evaluate(() => document.documentElement.dataset.theme = "amber");
      await f.page.locator(".group-card").scrollIntoViewIfNeeded();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal((await control.boundingBox())!.height, before!.height);
      await f.page.locator("#settings-access").screenshot({ path: `.artifacts/auth/extra-access-${width}.png` });
    }
    await f.page.locator(".group-other-permissions > summary").click();
    await f.page.getByRole("checkbox", { name: "查询事件记录", exact: true }).check();
    await f.page.getByRole("checkbox", { name: "访问萤火之森", exact: true }).uncheck();
    await picker.getByRole("button", { name: "移除陈仕奇", exact: true }).click();
    await save();
    const updated = (await f.security.listGroups())[0]!;
    assert.deepEqual(updated.memberIds, members.slice(1).map(member => member.id));
    assert.deepEqual(updated.permissions, ["audit:read"], "unchecking one grant preserves other selected grants");
    await f.page.setViewportSize({ width: 1440, height: 1000 });
    await f.page.evaluate(() => document.documentElement.dataset.theme = "blueprint");
    await f.page.locator("#settings-access").screenshot({ path: ".artifacts/auth/extra-access-expanded.png" });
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

it("creates an account from the personnel drawer with a generated password and a Chinese login name", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    const nameEntry = f.page.locator('[data-personnel-account="zhang"]');
    assert.equal(await nameEntry.innerText(), "创建账号");
    assert.equal(await nameEntry.evaluate(node => getComputedStyle(node).cursor), "pointer");
    assert.equal(await f.page.locator(".personnel-table").getByRole("button", { name: /创建账号/ }).count(), 0);
    assert.equal(await f.page.locator("#settings-workspace").evaluate(node => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) if (walker.currentNode.textContent?.trim() === ";") return true;
      return false;
    }), false);
    await mkdir(".artifacts/auth", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/auth/personnel-name-entry.png" });
    await f.page.locator('[data-personnel-account="zhang"]').click();
    const dialog = f.page.getByRole("dialog", { name: "创建账号", exact: true });
    assert.equal(await dialog.getByLabel("选择人员", { exact: true }).count(), 0);
    const accountInput = dialog.getByLabel("登录账号", { exact: true });
    assert.equal(await accountInput.inputValue(), "张三");
    assert.equal(await accountInput.isEditable(), false);
    assert.equal(await dialog.getByLabel("初始密码").count(), 0);
    await f.page.setViewportSize({ width: 390, height: 800 });
    await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const createBox = await dialog.boundingBox(); assert(createBox && createBox.x >= 0 && createBox.x + createBox.width <= 390);
    await mkdir(".artifacts/auth", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/auth/create-personnel-account-mobile.png" });
    await f.page.locator("#create-account-role-select > button").click();
    await f.page.getByRole("option", { name: "管理员", exact: true }).click();
    const [response] = await Promise.all([f.page.waitForResponse(response => response.url().endsWith("/api/v1/auth/users") && response.request().method() === "POST"), dialog.getByRole("button", { name: "创建账号", exact: true }).click()]);
    assert.equal(response.status(), 201);
    assert.deepEqual(response.request().postDataJSON(), { personnelId: "zhang", roles: ["admin"] });
    const created = await response.json();
    const result = f.page.getByRole("dialog", { name: "账号已创建", exact: true });
    assert.equal(await result.getByLabel("初始密码").inputValue(), created.initialPassword);
    assert.equal(await result.getByRole("button", { name: "完成", exact: true }).isDisabled(), true);
    await f.page.locator("#create-account-dialog").click({ position: { x: 2, y: 2 } });
    assert.equal(await result.count(), 1, "clicking outside the success dialog must not dismiss the one-time password");
    assert.equal(await result.getByLabel("初始密码").inputValue(), created.initialPassword);
    await f.page.keyboard.press("Escape");
    assert.equal(await result.count(), 1, "Escape must not dismiss the success dialog before the password is saved");
    const leavePrompt = f.page.waitForEvent("dialog");
    const reload = f.page.evaluate(() => { location.reload(); });
    const leaveDialog = await leavePrompt;
    assert.equal(leaveDialog.type(), "beforeunload");
    await leaveDialog.dismiss();
    await reload;
    assert.equal(await result.getByLabel("初始密码").inputValue(), created.initialPassword);
    await f.page.evaluate(() => { location.hash = "tasks"; });
    await f.page.locator('#app-shell[data-view="tasks"]').waitFor();
    assert.equal(await result.isVisible(), true, "internal navigation must preserve the credential dialog");
    await f.page.evaluate(() => { location.hash = "settings"; });
    await f.page.locator('#app-shell[data-view="settings"]').waitFor();
    assert.deepEqual(created.roles, ["admin"]);
    await f.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await result.getByRole("button", { name: "复制账号信息", exact: true }).click();
    await result.getByRole("button", { name: "已复制", exact: true }).waitFor();
    assert((await f.page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n") === `账号：${created.username}\n初始密码：${created.initialPassword}`, "Clipboard must contain the complete account information");
    await f.page.evaluate(() => navigator.clipboard.writeText("clipboard-test-marker"));
    await f.page.evaluate('Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async () => { throw new DOMException("Permission denied", "NotAllowedError"); } })');
    await result.getByRole("button", { name: "已复制", exact: true }).click();
    await result.getByRole("button", { name: "已复制", exact: true }).waitFor();
    assert((await f.page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n") === `账号：${created.username}\n初始密码：${created.initialPassword}`, "Fallback must replace the previous clipboard contents");
    assert.equal(await result.getByRole("button", { name: "已复制", exact: true }).evaluate(node => node === document.activeElement), true);
    assert.equal(await result.getByRole("alert").innerText(), "");
    assert.equal(await result.locator("textarea").count(), 0);
    assert.equal(await result.getByRole("button", { name: "完成", exact: true }).isDisabled(), true, "copying does not acknowledge that the credentials were saved");
    await result.getByRole("checkbox", { name: "我已保存账号和密码" }).check();
    await f.page.evaluate('Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => new Promise(resolve => { window.finishCredentialCopy = resolve; }) })');
    await result.getByRole("button", { name: "已复制", exact: true }).click();
    assert.equal(await result.getByRole("button", { name: "完成", exact: true }).isDisabled(), true, "the dialog must remain while copying is pending");
    await f.page.evaluate(() => { Reflect.get(window, "finishCredentialCopy")(); Reflect.deleteProperty(window, "finishCredentialCopy"); });
    await result.getByRole("button", { name: "已复制", exact: true }).waitFor();
    await result.getByRole("button", { name: "完成", exact: true }).click();
    assert.equal(await f.page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))), false, "the unload guard must be removed after completion");
    assert.equal(await f.page.locator('[data-personnel-account="zhang"]').count(), 0);
    await f.page.locator('[data-personnel-entry="person:zhang"][data-account-created="true"]').waitFor({ state: "attached" });
    await f.page.screenshot({ path: ".artifacts/auth/personnel-account-created-mobile.png" });
    assert.equal(await f.page.locator(`#role-${created.id}-select > button`).innerText(), "管理员");
    await f.page.keyboard.press("Escape");
    await accountAction(f.page, "退出登录");
    await login(f.page, "张三", created.initialPassword);
    await f.page.getByText("仅超级管理员可访问和修改设置。", { exact: true }).waitFor();
    assert.equal(await f.page.locator("#settings-platform").count(), 0);
    assert.equal(await f.page.locator("[data-personnel-account]").count(), 0);
  } finally { await f.close(); }
});

it("copies newly created credentials over plain HTTP inside the account dialog", { skip: !executablePath }, async () => {
  const f = await fixture(true);
  try {
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    assert.equal(await f.page.evaluate(() => window.isSecureContext), false);
    assert.equal(await f.page.evaluate(() => typeof navigator.clipboard), "undefined");
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    await f.page.locator('[data-personnel-account="zhang"]').click();
    const [response] = await Promise.all([
      f.page.waitForResponse(response => response.url().endsWith("/api/v1/auth/users") && response.request().method() === "POST"),
      f.page.getByRole("dialog", { name: "创建账号", exact: true }).getByRole("button", { name: "创建账号", exact: true }).click(),
    ]);
    assert.equal(response.status(), 201);
    const created = await response.json();
    const result = f.page.getByRole("dialog", { name: "账号已创建", exact: true });
    await result.getByRole("button", { name: "复制账号信息", exact: true }).click();
    await result.getByRole("button", { name: "已复制", exact: true }).waitFor();
    assert.equal(await result.getByRole("alert").innerText(), "");
    assert.equal(await result.locator("textarea").count(), 0);
    assert.equal(await result.getByRole("button", { name: "已复制", exact: true }).evaluate(node => node === document.activeElement), true);
    await f.page.evaluate(() => { document.execCommand = () => false; });
    await result.getByRole("button", { name: "已复制", exact: true }).click();
    await result.getByRole("alert").filter({ hasText: "复制失败" }).waitFor();
    assert.equal(await result.getByRole("button", { name: "已复制", exact: true }).count(), 0);
    assert.equal(await result.locator("textarea").count(), 0);
    assert.equal(await result.getByLabel("初始密码").inputValue(), created.initialPassword);
    assert.equal(await result.getByRole("button", { name: "完成", exact: true }).isDisabled(), true);
    await result.getByRole("checkbox", { name: "我已保存账号和密码" }).check();
    assert.equal(await result.getByRole("button", { name: "完成", exact: true }).isEnabled(), true, "manual saving remains possible when clipboard access fails");
    await result.getByRole("checkbox", { name: "我已保存账号和密码" }).uncheck();
    await f.page.evaluate(() => { Reflect.deleteProperty(document, "execCommand"); });
    await result.getByRole("button", { name: "复制账号信息", exact: true }).click();
    await result.getByRole("button", { name: "已复制", exact: true }).waitFor();
    assert.equal(await result.getByRole("alert").innerText(), "");
    await mkdir(".artifacts/auth", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/auth/account-copy-http.png", mask: [result.getByLabel("初始密码")] });
    // Read the real clipboard by pasting: Clipboard API is unavailable on this origin.
    await result.evaluate(node => { const input = document.createElement("textarea"); input.dataset.clipboardPaste = ""; node.append(input); input.focus(); });
    await f.page.keyboard.press("Control+V");
    assert(await result.locator("[data-clipboard-paste]").inputValue() === `账号：${created.username}\n初始密码：${created.initialPassword}`, "Pasting must reproduce the complete account information");
    await result.getByRole("checkbox", { name: "我已保存账号和密码" }).check();
    await f.page.evaluate(() => { location.hash = "tasks"; });
    await f.page.locator('#app-shell[data-view="tasks"]').waitFor();
    await result.getByRole("button", { name: "完成", exact: true }).click();
    await f.page.locator("#personnel-manage-dialog").waitFor({ state: "detached" });
    assert.equal(await f.page.locator("#app-shell").evaluate(node => node instanceof HTMLElement && node.inert), false);
    await f.page.locator('[data-platform-focus="home-ios"]').click();    await f.page.locator('[data-detail-platform="home-ios"]').click();
    await f.page.locator(".detail-close").click();
  } finally { await f.close(); }
});

it("lets ordinary members change their password without settings access and keeps the dialog aligned", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await login(f.page, "member");
    await f.page.getByText("数据设置暂不可用", { exact: true }).waitFor();
    await accountAction(f.page, "修改密码");
    const dialog = f.page.getByRole("dialog", { name: "修改密码", exact: true });
    for (const width of [1440, 390]) {
      await f.page.setViewportSize({ width, height: 800 });
      await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await dialog.boundingBox(); assert(box && box.x >= 0 && box.x + box.width <= width);
      const fields = await dialog.locator('input[type="password"]').evaluateAll(inputs => inputs.map(input => ({ x: input.getBoundingClientRect().x, width: input.getBoundingClientRect().width })));
      assert(fields.every(field => Math.abs(field.x - fields[0]!.x) < 1 && Math.abs(field.width - fields[0]!.width) < 1));
      const heading = await dialog.getByRole("heading", { name: "修改密码" }).boundingBox();
      const save = await dialog.getByRole("button", { name: "保存新密码" }).boundingBox();
      assert(heading && save && Math.abs(heading.x - fields[0]!.x) < 1 && Math.abs(save.x + save.width - fields[0]!.x - fields[0]!.width) < 1);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await mkdir(".artifacts/auth", { recursive: true });
    await f.page.screenshot({ path: ".artifacts/auth/change-password-mobile.png" });
    await dialog.getByLabel("当前密码", { exact: true }).fill("wrong-password");
    await dialog.getByLabel("新密码", { exact: true }).fill("new-password-123");
    await dialog.getByLabel("确认新密码", { exact: true }).fill("other-password-123");
    await dialog.getByRole("button", { name: "保存新密码" }).click();
    await dialog.getByRole("alert").filter({ hasText: "两次输入的新密码不一致" }).waitFor();
    await dialog.getByLabel("确认新密码", { exact: true }).fill("new-password-123");
    await dialog.getByRole("button", { name: "保存新密码" }).click();
    await dialog.getByRole("alert").filter({ hasText: "当前密码不正确" }).waitFor();
    await dialog.getByLabel("当前密码", { exact: true }).fill("test-password-123");
    await dialog.getByRole("button", { name: "保存新密码" }).click();
    await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
    await f.page.getByRole("button", { name: "关闭提示" }).click();
    await login(f.page, "member", "new-password-123");
    assert.equal(await f.page.locator("#settings-workspace").count(), 0);
  } finally { await f.close(); }
});


it("resets from the personnel drawer, copies over HTTP and forces the user to set their own password", { skip: !executablePath }, async () => {
  const f = await fixture(true);
  try {
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang", displayName: "张三" });
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    const entry = f.page.locator("#personnel-manage-dialog").getByRole("button", { name: "重置 张三 的密码" });
    let writes = 0;
    f.page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/password-reset")) writes++; });
    await entry.click();
    await f.page.getByRole("dialog", { name: "重置密码", exact: true }).getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(writes, 0);
    await mkdir(".artifacts/auth", { recursive: true });
    for (const width of [1440, 390]) {
      await f.page.setViewportSize({ width, height: 900 });
      await entry.scrollIntoViewIfNeeded();
      const actions = await f.page.locator(".personnel-account-actions").evaluate(node => [...node.children].map(item => { const box = item.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right, height: box.height }; }));
      await f.page.screenshot({ path: `.artifacts/auth/password-reset-card-${width}.png` });
      assert(actions.every(item => item.x >= 0 && item.right <= width && Math.abs(item.y + item.height / 2 - actions[0]!.y - actions[0]!.height / 2) < 1), JSON.stringify({ width, actions }));
      await entry.click();
      const dialog = f.page.getByRole("dialog", { name: "重置密码", exact: true });
      const box = await dialog.boundingBox(); assert(box && box.x >= 0 && box.x + box.width <= width);
      assert.equal(await dialog.getByLabel("登录账号").inputValue(), "member");
      await f.page.screenshot({ path: `.artifacts/auth/password-reset-confirm-${width}.png` });
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
    }
    await entry.click();
    const [response] = await Promise.all([
      f.page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/password-reset")),
      f.page.getByRole("button", { name: "确认重置", exact: true }).click(),
    ]);
    assert.equal(response.status(), 200); assert.equal(writes, 1);
    const { temporaryPassword } = await response.json();
    const success = f.page.getByRole("dialog", { name: "密码已重置", exact: true });
    assert.equal(await success.getByRole("button", { name: "取消", exact: true }).count(), 0);
    await f.page.locator("#reset-password-dialog").click({ position: { x: 2, y: 2 } });
    await f.page.keyboard.press("Escape");
    assert.equal(await success.getByLabel("新密码", { exact: true }).inputValue(), temporaryPassword);
    assert.equal(await success.getByRole("button", { name: "完成", exact: true }).isDisabled(), true);
    await success.getByRole("button", { name: "复制账号信息", exact: true }).click();
    await success.getByRole("button", { name: "已复制", exact: true }).waitFor();
    await f.page.screenshot({ path: ".artifacts/auth/password-reset-success.png", mask: [success.getByLabel("新密码", { exact: true })] });
    await success.evaluate(node => { const input = document.createElement("textarea"); input.dataset.paste = ""; node.append(input); input.focus(); });
    await f.page.keyboard.press("Control+V");
    assert(await success.locator("[data-paste]").inputValue() === `账号：member\n新密码：${temporaryPassword}`, "Copied credentials must match the generated password");
    await success.getByRole("checkbox", { name: "我已保存账号和密码" }).check();
    await success.getByRole("button", { name: "完成", exact: true }).click();
    await f.page.keyboard.press("Escape");
    await f.page.getByRole("button", { name: "管理 root", exact: true }).click();
    assert.equal(await f.page.getByRole("button", { name: "重置 root 的密码" }).count(), 0);
    await f.page.keyboard.press("Escape");
    await accountAction(f.page, "退出登录");
    await f.page.getByLabel("账号", { exact: true }).fill("member");
    await f.page.getByLabel("密码", { exact: true }).fill(temporaryPassword);
    await f.page.getByRole("button", { name: "登录", exact: true }).click();
    await f.page.getByRole("dialog", { name: "设置新密码", exact: true }).waitFor();
    assert.equal(await f.page.locator("#app-shell").count(), 0);
    await f.page.reload({ waitUntil: "networkidle" });
    const required = f.page.getByRole("dialog", { name: "设置新密码", exact: true });
    await required.waitFor(); await f.page.keyboard.press("Escape");
    assert.equal(await required.isVisible(), true);
    await f.page.screenshot({ path: ".artifacts/auth/password-reset-required.png" });
    await required.getByLabel("临时密码", { exact: true }).fill(temporaryPassword);
    await required.getByLabel("新密码", { exact: true }).fill("new-personal-password-123");
    await required.getByLabel("确认新密码", { exact: true }).fill("new-personal-password-123");
    await required.getByRole("button", { name: "保存新密码", exact: true }).click();
    await f.page.getByRole("heading", { name: "登录", exact: true }).waitFor();
    await login(f.page, "member", "new-personal-password-123");
    assert.equal(await f.page.getByRole("button", { name: /重置 .* 的密码/ }).count(), 0);
    await accountAction(f.page, "退出登录"); await login(f.page, "admin");
    assert.equal(await f.page.getByRole("button", { name: /重置 .* 的密码/ }).count(), 0);
  } finally { await f.close(); }
});

it("reconciles a lost reset response without generating a second password and detects stale confirmations", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang" });
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" });
    await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    const path = `**/api/v1/auth/users/${f.member.id}/password-reset`;
    let writes = 0;
    await f.page.route(path, async route => { writes++; await route.fetch(); await route.abort("failed"); });
    await f.page.getByRole("button", { name: "重置 张三 的密码" }).click();
    await f.page.getByRole("button", { name: "确认重置", exact: true }).click();
    const result = f.page.getByRole("dialog", { name: "密码已重置", exact: true });
    await result.getByRole("alert").filter({ hasText: "未收到新密码" }).waitFor();
    assert.equal(writes, 1);
    assert.equal((await f.accounts.findUser(f.member.id))?.passwordVersion, 1);
    assert.equal(await result.getByLabel("新密码", { exact: true }).count(), 0);
    assert.equal(await result.getByRole("button", { name: "确认重置", exact: true }).count(), 0);
    await f.page.unroute(path);
    await result.getByRole("button", { name: "重新确认", exact: true }).click();
    const stale = (await f.accounts.findUser(f.member.id))!;
    await f.accounts.saveUser({ ...stale, passwordVersion: stale.passwordVersion + 1 });
    await f.page.getByRole("button", { name: "确认重置", exact: true }).click();
    await f.page.getByRole("alert").filter({ hasText: "密码已发生变化" }).waitFor();
    assert.equal((await f.accounts.findUser(f.member.id))?.passwordVersion, 2);
    await f.page.locator("#reset-password-dialog").getByRole("button", { name: "关闭", exact: true }).click();
  } finally { await f.close(); }
});


it("keeps an uncertain reset read-only until it can be reconciled and retries with the same operation ID", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await f.accounts.saveUser({ ...f.member, personnelUserId: "dd-zhang" });
    await f.page.goto(f.base + "/management#settings", { waitUntil: "networkidle" }); await login(f.page, "root");
    await f.page.locator("#settings-personnel > summary").click();
    await f.page.getByRole("button", { name: "管理 张三", exact: true }).click();
    const path = `**/api/v1/auth/users/${f.member.id}/password-reset`;
    const ids: string[] = [];
    f.page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/password-reset")) ids.push(request.postDataJSON().operationId); });
    await f.page.route(path, route => route.abort("failed"));
    await f.page.route(path + "/*", route => route.abort("failed"));
    await f.page.getByRole("button", { name: "重置 张三 的密码" }).click();
    await f.page.getByRole("button", { name: "确认重置", exact: true }).click();
    await f.page.getByRole("alert").filter({ hasText: "暂时无法确认" }).waitFor();
    assert.equal(await f.page.getByRole("button", { name: "确认重置", exact: true }).count(), 0);
    await f.page.getByRole("button", { name: "核对结果", exact: true }).click();
    await f.page.getByRole("alert").filter({ hasText: "请稍后再次核对" }).waitFor();
    assert.equal(ids.length, 1);
    await f.page.unroute(path + "/*");
    await f.page.getByRole("button", { name: "核对结果", exact: true }).click();
    await f.page.getByRole("alert").filter({ hasText: "可重试同一次操作" }).waitFor();
    await f.page.unroute(path);
    await f.page.getByRole("button", { name: "确认重置", exact: true }).click();
    const result = f.page.getByRole("dialog", { name: "密码已重置", exact: true });
    await result.waitFor();
    assert.equal(ids.length, 2); assert.equal(ids[0], ids[1]);
    assert.equal((await f.accounts.findUser(f.member.id))?.passwordVersion, 1);
  } finally { await f.close(); }
});


it("lets only super admins correct testing stages, including waiting stages, with an explicit reason", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    await prepareTaskStage(f.tasks, f.task.id, { progress: "install-running" });
    await f.page.route("**/api/v1/test-reports?*", route => route.fulfill({ json: null }));
    await f.page.goto(f.base + "/management#tasks", { waitUntil: "networkidle" });
    await login(f.page, "root");
    await f.page.locator('[data-platform-focus="home-ios"]').click();    await f.page.locator('[data-detail-platform="home-ios"]').click();
    const select = f.page.locator("#task-progress-select > button");
    assert.equal(await select.isEnabled(), true);
    await select.click();
    assert.equal(await f.page.getByRole("option", { name: "报告准备", exact: true }).isDisabled(), true);
    await f.page.getByRole("option", { name: "待提测", exact: true }).click();
    const dialog = f.page.locator("#stage-correction-dialog");
    await dialog.waitFor();
    assert.equal(await f.page.locator("#task-progress").inputValue(), "install-running", "selection does not mutate the task before confirmation");
    await dialog.getByRole("button", { name: "确认调整", exact: true }).click();
    assert.equal(await dialog.locator('[role="alert"]').textContent(), "请填写调整原因");
    assert.equal((await f.repository.findCandidate(f.task.id))!.stageCorrections, undefined);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await f.page.locator("#task-progress").inputValue(), "install-running");
    await select.click(); await f.page.getByRole("option", { name: "待测试", exact: true }).click();
    await dialog.waitFor();
    const initial = await dialog.locator(".stage-correction-dialog").boundingBox(); assert(initial);
    await dialog.getByRole("button", { name: "确认调整", exact: true }).click();
    assert.deepEqual(await dialog.locator(".stage-correction-dialog").boundingBox(), initial, "required-field feedback keeps the dialog stable");
    await dialog.getByLabel("调整原因", { exact: false }).fill("平台登记错误，重新提测");
    await mkdir(".artifacts/stage-correction", { recursive: true });
    const themes = ["blueprint", "paper", "ocean", "amber"];
    for (const width of [1440, 390]) {
      await f.page.setViewportSize({ width, height: 900 });
      for (const theme of themes) {
        await f.page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        const bounds = await dialog.locator(".stage-correction-dialog").boundingBox(); assert(bounds);
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 900);
        const buttons = await dialog.locator("footer button").evaluateAll(nodes => nodes.map(node => { const b = node.getBoundingClientRect(); return { y: b.y, height: b.height, width: b.width }; }));
        assert.equal(buttons[0]!.y, buttons[1]!.y);
        assert.equal(buttons[0]!.height, buttons[1]!.height);
        await f.page.screenshot({ path: `.artifacts/stage-correction/${theme}-${width}.png` });
      }
    }
    const before = (await f.repository.findCandidate(f.task.id))!;
    await f.page.setViewportSize({ width: 1440, height: 1000 });
    const correctionResponse = f.page.waitForResponse(response => response.url().endsWith("/stage-correction") && response.request().method() === "POST");
    await dialog.getByRole("button", { name: "确认调整", exact: true }).click();
    assert.equal((await correctionResponse).status(), 200);
    await dialog.waitFor({ state: "detached" });
    await f.page.waitForFunction(() => (document.querySelector("#task-progress") as HTMLInputElement)?.value === "test-ready");
    const after = (await f.repository.findCandidate(f.task.id))!;
    assert.equal(after.targetProgress!["home-ios"]!.currentProgress, "test-ready");
    assert.deepEqual(after.targetProgress!["home-android"], before.targetProgress!["home-android"]);
    assert.equal(after.stageCorrections!.at(-1)!.reason, "平台登记错误，重新提测");
    assert.equal(await f.page.locator("#task-progress-status-select > button").isDisabled(), true);
    await select.click(); await f.page.getByRole("option", { name: "待提测", exact: true }).click();
    await dialog.getByLabel("调整原因", { exact: false }).fill("重新整理需求");
    await dialog.getByRole("button", { name: "确认调整", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await f.page.locator("#task-progress").inputValue(), "to-submit");
    await f.page.locator(".detail-close").click();
    await accountAction(f.page, "退出登录");
    for (const username of ["admin", "member"]) {
      await login(f.page, username);
      await f.page.locator('[data-platform-focus="home-ios"]').click();      await f.page.locator('[data-detail-platform="home-ios"]').click();
      assert.equal(await select.isDisabled(), true);
      await f.page.locator(".detail-close").click();
      await accountAction(f.page, "退出登录");
    }
  } finally { await f.close(); }
});

it("shows only configured plants, keeps grove positions and restores the selecting control", { skip: !executablePath }, async () => {
  const f = await fixture();
  try {
    const date = new Date("2026-12-14T00:00:00Z");
    const a = newPlant("10000000-0000-4000-8000-000000000001", {name:"绿萝",species:null,form:"broadleaf",location:{groveId:"main",siteId:"near-left"},environment:"散射光",notes:""},date);
    const b = newPlant("10000000-0000-4000-8000-000000000002", {name:"蕨",species:null,form:"fern",location:{groveId:"grove-b",siteId:"near-left"},environment:"",notes:""},date);
    await f.plants.create(a); await f.plants.create(b);
    const group = await f.security.createGroup("森林读者","",["plants:read"]);
    await f.security.updateGroup(group.id,{memberIds:[f.member.id]});
    await f.page.goto(f.base+"/management#plants");
    await login(f.page,"member");
    const node = f.page.locator(".forest-plant-node");
    await f.page.locator('.plants-stage[data-forest-projection="canopy"]').waitFor();
    await node.waitFor();
    assert.equal(await node.count(),1);
    assert.equal(await node.getAttribute("data-plant-id"),a.id);
    const bounds=await node.boundingBox(); assert.ok(bounds);
    await f.page.locator('.forest-canopy-botanicals[data-botanical-status="ready"]').waitFor();
    assert.equal(await f.page.locator('.forest-canopy-plant [data-botanical-paint="true"]').count(),1);
    assert.deepEqual(await node.boundingBox(),bounds);
    await node.click();
    await f.page.getByRole("region",{name:"绿萝养护详情"}).waitFor();
    await f.page.keyboard.press("Escape");
    assert.equal(await f.page.getByRole("region",{name:"绿萝养护详情"}).count(),0);
    assert.equal(await node.evaluate(el=>el===document.activeElement),true);
    await f.page.getByLabel("林间空间").selectOption("grove-b");
    await f.page.waitForFunction(id=>document.querySelector(".forest-plant-node")?.getAttribute("data-plant-id")===id,b.id);
    assert.deepEqual(await node.boundingBox(),bounds);
    await f.page.setViewportSize({width:390,height:844});
    const list = f.page.getByRole("navigation",{name:"林间植物"});
    await list.getByRole("button",{name:"蕨",exact:true}).click();
    await f.page.getByRole("region",{name:"蕨养护详情"}).waitFor();
    assert.ok(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await f.page.getByRole("button",{name:"关闭养护详情"}).click();
    assert.equal(await list.getByRole("button",{name:"蕨",exact:true}).evaluate(el=>el===document.activeElement),true);
    // 两级植株图集断图，新森林保持原画并回退矢量植株。
    await f.page.setViewportSize({width:1440,height:900});
    await f.page.route(/[/]botanical-canopy(?:-[^/]+)?[.]webp(?:[?]|$)/,route=>route.abort());
    await f.page.route(/[/]botanical(?:-[^/]+)?[.]png(?:[?]|$)/,route=>route.abort());
    await f.page.reload();
    await f.page.locator('.plants-stage[data-forest-projection="canopy"]').waitFor();
    await f.page.locator('.forest-canopy-botanicals[data-botanical-status="failed"]').waitFor();
    assert.equal(await f.page.locator('.forest-canopy-plant [data-botanical-paint="true"]').count(),0);
    assert.equal(await f.page.locator(".forest-canopy-plant .forest-plant-art").getAttribute("data-artwork"),"vector");
    const fallbackName=await node.getAttribute("aria-label");assert.ok(fallbackName);
    await node.click();
    await f.page.locator(".plants-detail").waitFor();
    assert.equal((await f.plants.list()).length,2);
  } finally { await f.close(); }
});

it("creates and cares for a real plant through protected forest controls", { skip: !executablePath }, async () => {
  const f=await fixture();
  try {
    await f.page.goto(f.base+"/management#plants");await login(f.page,"root");
    await f.page.getByRole("button",{name:"种植",exact:true}).click();
    const editor=f.page.getByRole("region",{name:"种植植物"});
    await editor.getByLabel("植物名称").fill("测试绿萝");
    await editor.getByRole("button",{name:"保存",exact:true}).click();
    await f.page.getByRole("region",{name:"测试绿萝养护详情"}).waitFor();
    const plant=(await f.plants.list())[0]!;assert.equal(plant.name,"测试绿萝");
    const detail=f.page.getByRole("region",{name:"测试绿萝养护详情"});
    await detail.getByRole("button",{name:"登记养护",exact:true}).click();
    const care=f.page.getByRole("region",{name:"登记养护"});
    await care.getByLabel("养护备注").fill("浇水记录");
    await care.getByRole("button",{name:"保存",exact:true}).click();
    await care.waitFor({state:"detached"});
    assert.equal((await f.plants.records(plant.id)).length,1);
    await detail.getByRole("button",{name:"养护历史",exact:true}).click();
    await f.page.getByRole("region",{name:"养护历史"}).getByText("浇水记录").waitFor();
    await detail.getByRole("button",{name:"归档植物",exact:true}).click();
    const archive=f.page.getByRole("region",{name:"归档植物"});
    await archive.getByRole("checkbox").check();
    await archive.getByRole("button",{name:"确认归档"}).click();
    await archive.waitFor({state:"detached"});
    assert.equal((await f.plants.list()).length,0);
    assert.equal((await f.plants.records(plant.id)).length,1);
    await f.page.getByRole("button",{name:"归档历史",exact:true}).click();
    const archived=f.page.getByRole("region",{name:"归档植物历史"});
    await archived.getByRole("button",{name:/测试绿萝/}).click();
    await archived.getByText("浇水记录").waitFor();
  }finally{await f.close();}
});

it("keeps the forest selection target immediate and the editor in the same interaction slot", { skip: !executablePath }, async () => {
  const f=await fixture();
  try {
    const date=new Date("2026-12-14T00:00:00Z");
    const a=newPlant("10000000-0000-4000-8000-000000000011",{name:"绿萝",species:null,form:"broadleaf",location:{groveId:"main",siteId:"near-left"},environment:"",notes:""},date);
    const b=newPlant("10000000-0000-4000-8000-000000000012",{name:"蕨",species:null,form:"fern",location:{groveId:"main",siteId:"near-right"},environment:"",notes:""},date);
    await f.plants.create(a);await f.plants.create(b);
    await f.page.setViewportSize({width:1440,height:900});
    await f.page.goto(f.base+"/management#plants");await login(f.page,"root");
    await f.page.locator('.plants-stage[data-forest-projection="canopy"]').waitFor();
    const first=f.page.locator('[data-plant-id="'+a.id+'"]'),second=f.page.locator('[data-plant-id="'+b.id+'"]');
    await first.click();
    const focus=f.page.locator(".forest-focus");
    assert.equal(await focus.getAttribute("data-visible"),"true");
    const before=await second.boundingBox();
    await second.click();
    assert.equal(await second.getAttribute("aria-pressed"),"true");
    assert.equal(await first.getAttribute("aria-pressed"),"false");
    assert.deepEqual(await second.boundingBox(),before);
    assert.ok(Math.abs(await focus.evaluate(el=>parseFloat(el.style.left))-835/1200*100)<.001);
    const detail=f.page.getByRole("region",{name:"蕨养护详情"});
    const bounds=await detail.boundingBox();assert.ok(bounds);
    await detail.getByRole("button",{name:"登记养护",exact:true}).click();
    const editor=f.page.getByRole("region",{name:"登记养护"});
    await editor.waitFor();
    assert.equal(await f.page.locator(".plants-detail").isVisible(),false);
    assert.equal(await editor.locator("..").getAttribute("class"),"plants-interaction-slot");
    assert.equal(await first.isDisabled(),true);
    await editor.getByLabel("养护备注").fill("未保存");
    await f.page.keyboard.press("Escape");
    await editor.waitFor({state:"detached"});
    assert.equal(await detail.getByRole("button",{name:"登记养护",exact:true}).evaluate(el=>el===document.activeElement),true);
    assert.equal((await f.plants.records(b.id)).length,0);
    await f.page.emulateMedia({reducedMotion:"reduce"});
    assert.equal(await focus.evaluate(el=>getComputedStyle(el).transitionDuration),"0s");
    await f.page.keyboard.press("Escape");
    assert.equal(await focus.getAttribute("data-visible"),"false");
    assert.equal(await second.evaluate(el=>el===document.activeElement),true);
  }finally{await f.close();}
});

it("uses the default canopy with real plants, local care and recoverable scene fallback", { skip: !executablePath }, async () => {
  const f=await fixture();
  try {
    const date=new Date("2026-12-14T00:00:00Z");
    const a=newPlant("10000000-0000-4000-8000-000000000021",{name:"林间绿萝",species:null,form:"broadleaf",location:{groveId:"main",siteId:"near-left"},environment:"",notes:""},date);
    const b=newPlant("10000000-0000-4000-8000-000000000022",{name:"林间蕨类",species:null,form:"fern",location:{groveId:"grove-b",siteId:"near-left"},environment:"",notes:""},date);
    await f.plants.create(a);await f.plants.create(b);
    await f.page.goto(f.base+"/management#plants");await login(f.page,"root");
    const stage=f.page.locator(".plants-stage"),node=f.page.locator(".forest-plant-node");
    const before=await f.plants.list();
    await f.page.locator('.plants-stage[data-forest-projection="canopy"]').waitFor();
    await node.waitFor();
    assert.equal(await f.page.getByRole("button",{name:"新森林试用",exact:true}).count(),0);
    await stage.locator('.forest-canopy-botanicals[data-botanical-status="ready"]').waitFor();
    assert.equal(await stage.locator(".forest-canopy-plant").count(),1);
    assert.equal(await stage.locator(".forest-botanical-sample").count(),0);
    assert.equal(await stage.locator(".forest-canopy-plant").getAttribute("data-canopy-plant-id"),a.id);
    assert.equal(await node.getAttribute("data-plant-id"),a.id);
    assert.equal(await node.locator(".forest-plant-art").count(),0);
    const sceneBox=await stage.boundingBox(),hitBox=await node.boundingBox();assert.ok(sceneBox&&hitBox);
    assert.ok(Math.abs((hitBox.x+hitBox.width/2-sceneBox.x)/sceneBox.width-365/1200)<.002);
    assert.ok(Math.abs((hitBox.y+hitBox.height*116/130-sceneBox.y)/sceneBox.height-551/600)<.002);
    assert.deepEqual(await f.plants.list(),before);
    const feedback=stage.locator(".canopy-plant-feedback");
    await node.hover();
    await stage.locator('.canopy-plant-feedback[data-feedback="attentive"]').waitFor();
    assert.deepEqual(await node.boundingBox(),hitBox);
    await f.page.mouse.down();
    await stage.locator('.canopy-plant-feedback[data-feedback="pressed"]').waitFor();
    assert.deepEqual(await node.boundingBox(),hitBox);
    assert.equal(await feedback.evaluate(el=>getComputedStyle(el).scale),"1");
    await f.page.mouse.up();
    await f.page.mouse.move(1,1);
    await stage.locator('.canopy-plant-feedback[data-feedback="selected"]').waitFor();
    const detail=f.page.getByRole("region",{name:"林间绿萝养护详情"});
    await detail.waitFor();
    assert.ok(Math.abs(await f.page.locator(".forest-focus").evaluate(el=>parseFloat(el.style.left))-365/1200*100)<.001);
    await f.page.getByRole("button",{name:"在林间登记养护"}).click();
    const editor=f.page.getByRole("region",{name:"登记养护"});
    await editor.getByLabel("养护备注").fill("新森林真实养护");
    assert.equal(await node.isDisabled(),true);
    await editor.getByRole("button",{name:"保存",exact:true}).click();
    await editor.waitFor({state:"detached"});
    assert.equal((await f.plants.records(a.id)).length,1);
    assert.equal((await f.plants.records(b.id)).length,0);
    assert.equal(await stage.getAttribute("data-forest-projection"),"canopy");
    assert.equal(await node.getAttribute("aria-pressed"),"true");
    await f.page.getByLabel("林间空间").selectOption("grove-b");
    await f.page.waitForFunction(id=>document.querySelector(".forest-canopy-plant")?.getAttribute("data-canopy-plant-id")===id,b.id);
    assert.equal(await node.getAttribute("data-plant-id"),b.id);
    await f.page.setViewportSize({width:390,height:844});
    await f.page.getByRole("navigation",{name:"林间植物"}).getByRole("button",{name:"林间蕨类",exact:true}).click();
    await f.page.getByRole("region",{name:"林间蕨类养护详情"}).waitFor();
    assert.ok(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const artRoute=/[/]enchanted-canopy(?:-[^/]+)?[.]webp(?:[?]|$)/;
    await f.page.route(artRoute,route=>route.abort());
    await f.page.reload();
    await f.page.getByText("森林画面加载失败，已启用兼容场景。",{exact:true}).waitFor();
    assert.equal(await stage.getAttribute("data-forest-projection"),"legacy");
    assert.equal(await stage.locator(".forest-canopy-plant").count(),0);
    await node.waitFor({state:"attached"});
    assert.equal(await node.count(),1);
    assert.equal((await f.plants.records(a.id)).length,1);
    await f.page.unroute(artRoute);
    await f.page.getByRole("button",{name:"重新加载画面",exact:true}).click();
    await f.page.locator('.plants-stage[data-forest-projection="canopy"]').waitFor();
    assert.equal(await node.getAttribute("data-plant-id"),a.id);
    assert.equal((await f.plants.records(a.id)).length,1);
    await f.page.reload();
    await f.page.locator('.plants-stage[data-forest-projection="canopy"]').waitFor();
  }finally{await f.close();}
});

it("rejects malformed forest snapshots and clears old data on actor mismatch", { skip: !executablePath }, async () => {
  const f=await fixture();
  try {
    const plant=newPlant("10000000-0000-4000-8000-000000000031",{name:"快照测试绿萝",species:null,form:"broadleaf",location:{groveId:"main",siteId:"near-left"},environment:"",notes:""},new Date("2026-12-14T00:00:00Z"));
    await f.plants.create(plant);
    await f.page.goto(f.base+"/management#plants");await login(f.page,"root");
    const node=f.page.locator(".forest-plant-node");
    await node.waitFor();await node.click();
    await f.page.getByRole("region",{name:"快照测试绿萝养护详情"}).waitFor();
    const route=/[/]api[/]v1[/]plants$/;
    await f.page.route(route,r=>r.fulfill({status:200,contentType:"application/json",body:JSON.stringify({today:"2026-12-14",plants:[{...plant,due:{}}]})}));
    await f.page.getByRole("button",{name:"刷新",exact:true}).click();
    await f.page.getByText("刷新失败，当前为上次读取的数据：植物数据格式无效",{exact:true}).waitFor();
    assert.equal(await node.count(),1);
    assert.equal(await f.page.getByRole("button",{name:"登记养护",exact:true}).isDisabled(),true);
    await f.page.unroute(route);
    await f.page.route(route,r=>r.fulfill({status:409,contentType:"application/json",body:JSON.stringify({error:"登录账号已变化，请刷新页面后操作"})}));
    await f.page.getByRole("button",{name:"刷新",exact:true}).click();
    await f.page.getByRole("alert").filter({hasText:"登录账号已变化"}).waitFor();
    assert.equal(await node.count(),0);
    assert.equal(await f.page.locator(".plants-detail").count(),0);
    assert.equal(await f.page.locator(".forest-local-actions").count(),0);
    await f.page.unroute(route);
    await f.page.getByRole("button",{name:"重新读取",exact:true}).click();
    await node.waitFor();
    assert.equal(await node.getAttribute("aria-pressed"),"false");
    assert.equal((await f.plants.list()).length,1);
  }finally{await f.close();}
});
