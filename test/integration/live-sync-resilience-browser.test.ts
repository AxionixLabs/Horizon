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
import { observeReleaseRepository } from "../../src/release-testing/observable-repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createSecurityModule } from "../../src/security/module.js";
import { SecurityService } from "../../src/security/service.js";
import { loadAuthConfig } from "../../src/security/auth-config.js";
import { InMemorySecurityRepository, newAuthUser } from "../../src/security/repository.js";
import { hashPassword } from "../../src/security/password.js";
import { listenForBrowser } from "../helpers/browser-server.js";
import { THEMES } from "../../src/management-ui/themes.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
const password = "sync-test-password-123";
const gate = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };

/** Real session cookies and authorization; only latency is intercepted by these tests. */
async function fixture() {
  const repository = observeReleaseRepository(new InMemoryReleaseTestingRepository()), tasks = new ReleaseTestingService(repository);
  const accounts = new InMemorySecurityRepository();
  const security = new SecurityService(loadAuthConfig({ AUTH_BOOTSTRAP_USERNAME: "root", AUTH_BOOTSTRAP_PASSWORD: password }), accounts);
  await tasks.saveTargets([{ id: "home-ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true }]);
  const project = (await tasks.board()).projects[0]!;
  const task = await tasks.createCandidate({ projectId: project.id, title: "同步韧性验证", owner: "测试人员", linkedTargets: ["home-ios"] });
  const app = createRelayApplication([createSecurityModule(security), createManagementUiModule(), createReleaseTestingModule(repository)]).setAuthenticator(security);
  await app.initialize();
  for (const role of ["admin", "member"] as const) await accounts.saveUser(newAuthUser({ username: role, displayName: role, passwordHash: hashPassword(password), roles: [role], active: true }));
  const server = createRelayHttpServer({ notificationQueue: { driver: "inline" } }, app), base = await listenForBrowser(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  const errors: string[] = [];
  const open = async (username: string) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    assert.equal((await context.request.post(base + "/api/v1/auth/login", { data: { username, password } })).status(), 200);
    const page = await context.newPage(); page.setDefaultTimeout(10000); page.on("pageerror", error => errors.push(error.message));
    await page.goto(base + "/management#tasks", { waitUntil: "domcontentloaded" });
    await page.locator(".platform-sync-status[data-state=live]").waitFor();
    await page.locator(`[data-task-open="${task.id}"]`).waitFor();
    return page;
  };
  return { accounts, repository, tasks, task, browser, base, errors, open,
    async close() { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.dispose(); } };
}

async function requirement(page: Page, id: string) {
  await page.locator(`[data-task-open="${id}"]`).click();
  await page.getByRole("tab", { name: /需求内容/ }).click();
  await page.locator("#requirement-summary").waitFor();
}
async function settlePaint(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

it("never paints a delayed automatic snapshot after a drag ends, and fetches the latest committed state", { skip: !executablePath, timeout: 45000 }, async () => {
  const f = await fixture(), captured = gate(), release = gate();
  try {
    const reader = await f.open("admin"), writer = await f.open("root");
    let holdNext = true, reads = 0;
    await reader.route("**/api/v1/management/board", async route => {
      reads++;
      if (!holdNext) return route.continue();
      holdNext = false;
      const response = await route.fetch(); captured.resolve(); await release.promise;
      await route.fulfill({ response });
    });
    await reader.evaluate(id => {
      const node = document.querySelector(`[data-task-open="${id}"]`)!;
      const titles: string[] = [];
      (window as unknown as { syncTitles: string[] }).syncTitles = titles;
      new MutationObserver(() => titles.push(node.textContent ?? "")).observe(node, { childList: true, characterData: true, subtree: true });
    }, f.task.id);
    await f.tasks.updateCandidate(f.task.id, { title: "已过期的响应" }); await captured.promise;
    const handle = reader.locator(`[data-task-id="${f.task.id}"] .task-sort-handle`);
    await handle.dispatchEvent("dragstart", { dataTransfer: await reader.evaluateHandle(() => new DataTransfer()) });
    await f.tasks.updateCandidate(f.task.id, { title: "拖动后最新版本" });
    await writer.getByRole("button", { name: "拖动后最新版本", exact: true }).waitFor();
    assert.equal(reads, 1, "in-flight reads stay single-flight during dragging");
    await handle.dispatchEvent("dragend"); release.resolve();
    await reader.getByRole("button", { name: "拖动后最新版本", exact: true }).waitFor();
    assert.equal(reads, 2);
    assert.equal(await reader.evaluate(() => (window as unknown as { syncTitles: string[] }).syncTitles.includes("已过期的响应")), false);
    assert.deepEqual(f.errors, []);
  } finally { release.resolve(); await f.close(); }
});

it("arbitrates simultaneous saves from independent logged-in administrators without losing the rejected draft", { skip: !executablePath, timeout: 45000 }, async () => {
  const f = await fixture(), release = gate();
  try {
    const root = await f.open("root"), admin = await f.open("admin"), member = await f.open("member");
    await requirement(root, f.task.id); await requirement(admin, f.task.id);
    await root.locator("#requirement-summary").fill("超管的独立草稿");
    await admin.locator("#requirement-summary").fill("管理员的独立草稿");
    const ready = gate(); let writes = 0;
    for (const page of [root, admin]) await page.route(`**/api/v1/management/tasks/${f.task.id}`, async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      if (++writes === 2) ready.resolve();
      await release.promise; await route.continue();
    });
    const responses = [root, admin].map(page => page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/tasks/${f.task.id}`)));
    const clicks = Promise.all([root.locator("#save-state").click(), admin.locator("#save-state").click()]);
    await ready.promise; release.resolve(); await clicks;
    const results = await Promise.all(responses);
    assert.deepEqual(results.map(response => response.status()).sort(), [200, 400]);
    const loser = results[0]!.status() === 400 ? root : admin;
    const expectedDraft = loser === root ? "超管的独立草稿" : "管理员的独立草稿";
    await loser.getByRole("button", { name: "任务状态：有新修改", exact: true }).waitFor();
    assert.equal(await loser.locator("#requirement-summary").inputValue(), expectedDraft);
    assert.notEqual((await f.tasks.board()).candidates.find(task => task.id === f.task.id)!.requirement?.summary, expectedDraft);
    const forbidden = await member.request.patch(`${f.base}/api/v1/management/tasks/${f.task.id}`, { data: { title: "越权修改" } });
    assert.equal(forbidden.status(), 403);
    assert.equal(await member.locator("#new-candidate").count(), 0);
    assert.deepEqual(f.errors, []);
  } finally { release.resolve(); await f.close(); }
});

it("cleans up on logout despite a slow read, switches accounts, and expires a disabled account", { skip: !executablePath, timeout: 45000 }, async () => {
  const f = await fixture(), captured = gate(), release = gate();
  try {
    const page = await f.open("root"); await page.clock.install();
    let holdNext = true, reads = 0, connections = 0;
    page.on("request", request => { if (request.url().endsWith("/api/v1/management/events")) connections++; });
    await page.route("**/api/v1/management/board", async route => {
      reads++;
      if (!holdNext) return route.continue();
      holdNext = false;
      const response = await route.fetch(); captured.resolve(); await release.promise;
      await route.fulfill({ response }).catch(() => {}); // The old session is expected to abort this request.
    });
    await f.tasks.updateCandidate(f.task.id, { title: "旧会话的慢响应" });
    await page.clock.runFor(500); await captured.promise;
    await page.getByRole("button", { name: /^账号菜单：/ }).click();
    await page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
    await page.getByRole("button", { name: "登录", exact: true }).waitFor();
    release.resolve();
    const stoppedReads = reads;
    await page.clock.runFor(120000); assert.equal(reads, stoppedReads); assert.equal(connections, 0);
    await page.getByLabel("账号", { exact: true }).fill("member");
    await page.getByLabel("密码", { exact: true }).fill(password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.locator(".platform-sync-status[data-state=live]").waitFor();
    await page.getByRole("button", { name: "旧会话的慢响应", exact: true }).waitFor();
    assert.equal(connections, 1); assert.equal(await page.locator("#new-candidate").count(), 0);
    const member = (await f.accounts.findUserByUsername("member"))!;
    await f.accounts.saveUser({ ...member, active: false }); f.repository.changes.invalidate();
    await page.locator(".platform-sync-status[data-state=polling]").waitFor();
    await page.clock.runFor(15000);
    await page.getByRole("button", { name: "登录", exact: true }).waitFor();
    assert.equal(await page.locator("#app-shell").count(), 0);
    const finalReads = reads; await page.clock.runFor(120000); assert.equal(reads, finalReads);
    assert.deepEqual(f.errors, []);
  } finally { release.resolve(); await f.close(); }
});

it("preserves scroll, caret, pending files and control geometry through remote edits in all four themes", { skip: !executablePath, timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    await f.tasks.updateCandidate(f.task.id, { title: "同步布局版本 00" });
    const page = await f.open("admin"); let revision = 0;
    await mkdir(".artifacts/live-sync/deep-layout", { recursive: true });
    for (const theme of THEMES) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator(".platform-theme > button").click();
      await page.locator(".platform-theme-grid").getByRole("button", { name: theme.name, exact: true }).click();
      await requirement(page, f.task.id);
      const field = page.locator("#requirement-summary");
      const draftTitle = await page.locator("#task-title").inputValue();
      const text = Array.from({ length: 50 }, (_, i) => `第 ${i + 1} 行待保存需求，远端同步不得覆盖。`).join("\n");
      await field.fill(text);
      await page.locator('#detail-requirement input[type="file"]').setInputFiles({ name: "pending-requirement.txt", mimeType: "text/plain", buffer: Buffer.from("local pending attachment") });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 740 }); await settlePaint(page);
        await field.evaluate(element => { const node = element as HTMLTextAreaElement; node.focus({ preventScroll: true }); node.setSelectionRange(4, 11); node.scrollTop = 60; node.closest(".detail-page-scroll")!.scrollTop = 90; });
        await settlePaint(page);
        const positions = () => page.evaluate(() => {
          const input = document.querySelector<HTMLTextAreaElement>("#requirement-summary")!;
          const geometry = [".evidence-dialog", "#save-state", ".detail-tabs", "#requirement-summary"].map(selector => {
            const box = document.querySelector(selector)!.getBoundingClientRect(); return [box.x, box.y, box.width, box.height];
          });
          return { geometry, scroll: input.closest(".detail-page-scroll")!.scrollTop, inputScroll: input.scrollTop,
            start: input.selectionStart, end: input.selectionEnd, focused: input === document.activeElement };
        });
        const before = await positions();
        const title = `同步布局版本 ${String(++revision).padStart(2, "0")}`;
        const refreshed = page.waitForResponse(async response => response.request().method() === "GET"
          && new URL(response.url()).pathname === `/api/v1/management/tasks/${f.task.id}`
          && response.ok() && (await response.json() as { task?: { title: string } }).task?.title === title);
        await f.tasks.updateCandidate(f.task.id, { title });
        await refreshed;
        await page.getByRole("button", { name: "任务状态：有新修改", exact: true }).waitFor(); await settlePaint(page);
        assert.equal(await page.locator("#task-title").inputValue(), draftTitle, "remote changes retain the entire editing draft");
        assert.deepEqual(await positions(), before, `${theme.id} at ${width}px must preserve editing geometry and caret`);
        assert.equal(await field.inputValue(), text);
        assert.equal(await page.locator('#detail-requirement input[type="file"]').evaluate(node => (node as HTMLInputElement).files?.[0]?.name), "pending-requirement.txt");
        assert.equal(await page.locator(".evidence-dialog").evaluate(node => node.scrollWidth <= node.clientWidth), true);
        await page.screenshot({ path: `.artifacts/live-sync/deep-layout/${theme.id}-${width}.png` });
      }
      await page.locator(".detail-close").click();
      await page.getByRole("button", { name: "放弃并关闭", exact: true }).click();
      await page.locator(".evidence-dialog").waitFor({ state: "hidden" });
    }
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

it("consumes a notification task deep link so a full reload never reopens the modal", { skip: !executablePath, timeout: 30000 }, async () => {
  const f = await fixture();
  try {
    const page = await f.open("admin");
    await page.goto(`${f.base}/management?task=${encodeURIComponent(f.task.id)}&view=tasks#tasks`, { waitUntil: "domcontentloaded" });
    await page.locator("#evidence-modal").waitFor();
    assert.equal(await page.evaluate(() => new URL(location.href).search), "?view=tasks");
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
      await page.locator(".platform-sync-status[data-state=live]").waitFor();
      assert.equal(await page.locator("#evidence-modal").count(), 0, "a reload must return to the task list");
    }
    await page.locator(`[data-task-open="${f.task.id}"]`).click();
    await page.locator("#evidence-modal").waitFor();
    assert.equal(new URL(page.url()).search, "?view=tasks", "opening a card must not persist a modal route");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
    assert.equal(await page.locator("#evidence-modal").count(), 0);
    await page.getByRole("link", { name: "平台总览", exact: true }).click();
    await page.locator('#app-shell[data-view="home"]').waitFor();
    await page.goBack();
    await page.locator('#app-shell[data-view="tasks"]').waitFor();
    assert.equal(await page.locator("#evidence-modal").count(), 0, "back must not replay the consumed task link");
    await page.goForward();
    await page.locator('#app-shell[data-view="home"]').waitFor();
    assert.equal(await page.locator("#evidence-modal").count(), 0);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

it("discards stale or ambiguous task links and never carries them from other modules into tasks", { skip: !executablePath, timeout: 30000 }, async () => {
  const f = await fixture();
  try {
    const page = await f.open("admin");
    for (const query of ["task=deleted-task", "task=", `task=${f.task.id}&task=${f.task.id}`]) {
      await page.goto(`${f.base}/management?${query}&keep=1#tasks`, { waitUntil: "domcontentloaded" });
      await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
      assert.equal(new URL(page.url()).search, "?keep=1");
      assert.equal(await page.locator("#evidence-modal").count(), 0);
    }
    for (const module of ["home", "settings", "qa"]) {
      await page.goto(`${f.base}/management?task=${f.task.id}&keep=1#${module}`, { waitUntil: "domcontentloaded" });
      await page.locator(`#app-shell[data-view="${module}"]`).waitFor();
      assert.equal(new URL(page.url()).search, "?keep=1");
      await page.getByRole("link", { name: "任务管理", exact: true }).click();
      await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
      assert.equal(await page.locator("#evidence-modal").count(), 0, `${module} must not carry a pending task modal`);
    }
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

it("opens a fresh task link after login once without replaying it for the next account", { skip: !executablePath, timeout: 30000 }, async () => {
  const f = await fixture();
  try {
    const page = await f.browser.newPage(); page.setDefaultTimeout(10000);
    page.on("pageerror", error => f.errors.push(error.message));
    await page.addInitScript(() => history.replaceState({ retained: "navigation-state" }, ""));
    await page.goto(`${f.base}/management?task=${f.task.id}&view=tasks#tasks`, { waitUntil: "domcontentloaded" });
    const login = async (username: string) => {
      await page.getByLabel("账号", { exact: true }).fill(username);
      await page.getByLabel("密码", { exact: true }).fill(password);
      await page.getByRole("button", { name: "登录", exact: true }).click();
    };
    await login("admin");
    await page.locator("#evidence-modal").waitFor();
    assert.equal(new URL(page.url()).search, "?view=tasks");
    assert.deepEqual(await page.evaluate(() => history.state), { retained: "navigation-state" });
    await page.locator(".detail-close").click();
    await page.getByRole("button", { name: /^账号菜单：/ }).click();
    await page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
    await login("member");
    await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
    assert.equal(await page.locator("#evidence-modal").count(), 0);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

it("does not replay an unconsumed task link when reloading during authentication or restoring document history", { skip: !executablePath, timeout: 30000 }, async () => {
  const f = await fixture();
  try {
    const page = await f.open("admin"), waiting = gate(), release = gate();
    let hold = true;
    await page.route("**/api/v1/auth/me", async route => {
      if (hold) { hold = false; waiting.resolve(); await release.promise; await route.abort().catch(() => {}); }
      else await route.continue();
    });
    await page.goto(`${f.base}/management?task=${f.task.id}#tasks`, { waitUntil: "domcontentloaded" });
    await waiting.promise;
    assert.equal(new URL(page.url()).searchParams.get("task"), f.task.id, "the original request has not consumed the link yet");
    await page.reload({ waitUntil: "domcontentloaded" });
    release.resolve();
    await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
    assert.equal(await page.locator("#evidence-modal").count(), 0, "F5 during startup must not open a modal");
    assert.equal(new URL(page.url()).search, "");
    // Simulate an old, unconsumed history entry from an earlier application build.
    await page.evaluate(id => history.replaceState(history.state, "", `?task=${id}#tasks`), f.task.id);
    await page.goto("about:blank");
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.locator(`[data-task-open="${f.task.id}"]`).waitFor();
    assert.equal(await page.locator("#evidence-modal").count(), 0, "document history must not replay old links");
    assert.equal(new URL(page.url()).search, "");
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});
