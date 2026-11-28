import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Locator } from "playwright-core";
import { fulfillAuthenticatedFrontend } from "../helpers/frontend-route.js";
import { qaRecentView, releaseReport, weeklyConnectionId, weeklyPreview } from "../helpers/report-ui-fixture.js";
import { renderQaPage } from "../../src/reporting/page.js";
import { renderTestReportPage } from "../../src/test-reports/page.js";
import { summarizeReport } from "../../src/test-reports/report-list.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
const output = ".artifacts/frontend-reports-after-2026-11-21";

describe("integrated weekly and frozen reports", { skip: !executablePath }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch({ executablePath, headless: true }); await mkdir(output, { recursive: true }); });
  after(async () => { await browser?.close(); });
  async function fixture(hash = "weekly", width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const errors: string[] = [], calls: Array<{ path: string; method: string; body?: Record<string, string> }> = [];
    const flags = { writeError: false, previewError: false, applyStatus: "applied", failQa: false, missingComparison: false, repairStatus: "waiting", slowQa: undefined as Promise<void> | undefined, gate: undefined as Promise<void> | undefined };
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      if (await fulfillAuthenticatedFrontend(route)) return;
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      const body = request.method() === "POST" ? request.postDataJSON() as Record<string, string> : undefined;
      calls.push({ path, method: request.method(), body });
      if (path === "/api/v1/management/board") return route.fulfill({ status: 503, json: { error: "task module intentionally unavailable" } });
      if (path === "/api/v1/weekly-reports/status") return route.fulfill({ json: { repairAvailable: true } });
      if (path === "/api/v1/weekly-reports/config") {
        if (flags.gate) await flags.gate;
        return route.fulfill({ status: flags.writeError && body ? 503 : 200, json: flags.writeError && body ? { error: "配置暂时无法保存" } : { id: weeklyConnectionId, name: body?.name || "测试人员", group: body?.group || "APP组", position: body?.position || "App测试" } });
      }
      if (path === "/api/v1/weekly-reports/preview") return route.fulfill({ status: flags.previewError ? 503 : 200, json: flags.previewError ? { error: "weekly report AI summary unavailable" } : weeklyPreview });
      if (path === "/api/v1/weekly-reports/apply") return route.fulfill({ status: 202, json: { runId: weeklyPreview.runId, status: flags.applyStatus, preview: weeklyPreview } });
      if (path.endsWith("/mcp-repair/start")) return route.fulfill({ json: { repairId: weeklyConnectionId, qrDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", expiresAt: new Date(Date.now() + 300_000).toISOString() } });
      if (path.endsWith("/mcp-repair/poll")) return route.fulfill({ json: { status: flags.repairStatus, ...(flags.repairStatus === "authenticated" ? { url: "https://mcp-gw.dingtalk.com/server/fixture?key=fixture-only", profile: { name: "扫码人" } } : {}) } });
      if (path === "/api/v1/reports/qa/recent") {
        if (url.searchParams.get("profile") !== "web" && flags.slowQa) await flags.slowQa;
        const view = await qaRecentView(url.searchParams.get("profile") === "web" ? "web" : "app", url.searchParams.get("date") ?? undefined);
        if (flags.missingComparison) delete view.snapshot!.comparison;
        return route.fulfill({ status: flags.failQa ? 503 : 200, json: flags.failQa ? { error: "QA history unavailable" } : view });
      }
      if (path === `/api/v1/test-reports/${releaseReport.id}`) return route.fulfill({ json: releaseReport });
      if (path === "/api/v1/test-reports/list") return route.fulfill({ json: { items: [summarizeReport(releaseReport, true)], total: 1, page: 1, pageSize: 7, projects: [{ id: releaseReport.projectId, name: releaseReport.projectName }] } });
      if (path === `/api/v1/test-reports/${releaseReport.id}/page`) return route.fulfill({ contentType: "text/html", body: renderTestReportPage(releaseReport) });
      if (path === "/reports/qa") return route.fulfill({ contentType: "text/html", body: renderQaPage(await qaRecentView(), true) });
      return route.fulfill({ status: 404, json: { error: "isolated fixture: route unavailable" } });
    });
    await page.goto("http://127.0.0.1/management#" + hash, { waitUntil: "networkidle" });
    return { page, context, flags, errors, calls };
  }
  it("keeps drafts through navigation, never writes without confirmation, and checks applied state", async () => {
    const f = await fixture();
    try {
      const { page, flags, calls } = f;
      assert.equal(await page.locator("#weekly-title").innerText(), "智能周报", "independent of a failed task API");
      await page.locator("#weekly-name").fill("测试人员");
      await page.locator("#weekly-url").fill("https://mcp-gw.dingtalk.com/server/fixture?key=fixture-only");
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "QA 日报", exact: true }).click();
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "智能周报", exact: true }).click();
      assert.equal(await page.locator("#weekly-name").inputValue(), "测试人员");
      flags.writeError = true; await page.getByRole("button", { name: "保存个人配置", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "配置暂时无法保存" }).waitFor();
      assert.match(await page.locator("#weekly-url").inputValue(), /fixture-only/);
      flags.writeError = false;
      let release!: () => void; flags.gate = new Promise<void>(resolve => { release = resolve; });
      await page.locator("#weekly-name").evaluate(input => { const form = (input as HTMLInputElement).form!; form.requestSubmit(); form.requestSubmit(); });
      await page.waitForFunction(() => (document.querySelector("#weekly-name") as HTMLInputElement).disabled);
      release(); await page.getByRole("button", { name: "读取并生成预览", exact: true }).waitFor();
      await page.waitForFunction(() => (document.querySelector("#weekly-url") as HTMLInputElement).value === "");
      assert.equal(calls.filter(call => call.path.endsWith("/config") && call.method === "POST").length, 2);
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /fixture-only|mcp-gw/);
      assert.equal(calls.filter(call => call.path.endsWith("/preview")).length, 0);
      flags.previewError = true; await page.getByRole("button", { name: "读取并生成预览", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "AI 摘要暂不可用" }).waitFor();
      flags.previewError = false; await page.getByRole("button", { name: "读取并生成预览", exact: true }).click();
      await page.getByRole("heading", { name: "本期周报预览" }).waitFor();
      await page.getByRole("button", { name: "确认写回本期周报", exact: true }).click(); await page.locator("#confirm-cancel").click();
      assert.equal(calls.filter(call => call.path.endsWith("/apply")).length, 0);
      flags.applyStatus = "queued"; await page.getByRole("button", { name: "确认写回本期周报", exact: true }).click(); await page.locator("#confirm-accept").click();
      await page.getByRole("status").filter({ hasText: "未确认最终写回结果" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "本期已写回", exact: true }).count(), 0);
      flags.applyStatus = "applied"; await page.getByRole("button", { name: "确认写回本期周报", exact: true }).click(); await page.locator("#confirm-accept").click();
      await page.getByRole("button", { name: "本期已写回", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "本期已写回", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: "关闭提示", exact: true }).click();
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: `${output}/weekly-1440.png`, fullPage: true });
      await page.locator("#weekly-name").fill("其他人");
      assert.equal(await page.getByRole("heading", { name: "本期周报预览" }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "读取并生成预览", exact: true }).isDisabled(), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("loads the weekly page cleanly on the first navigation from the home page", async () => {
    const f = await fixture("home");
    try {
      const { page, errors, calls } = f;
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "智能周报", exact: true }).click();
      await page.getByRole("heading", { name: "智能周报", exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector("#weekly-name") !== null);
      assert.equal(await page.locator(".report-message").count(), 0);
      assert.deepEqual(errors, []);
      assert.ok(calls.some(call => call.path === "/api/v1/weekly-reports/status"));
    } finally { await f.context.close(); }
  });
  it("pauses QR polling off-page, resumes once, and never persists the returned credential", async () => {
    const f = await fixture("weekly", 390);
    try {
      const { page, calls, flags } = f;
      await page.getByRole("button", { name: "扫码更新 MCP" }).click();
      await page.getByRole("img", { name: "钉钉登录二维码" }).waitFor();
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "QA 日报", exact: true }).click();
      const polls = calls.filter(call => call.path.endsWith("/poll")).length;
      await page.waitForTimeout(2200);
      assert.equal(calls.filter(call => call.path.endsWith("/poll")).length, polls);
      flags.repairStatus = "authenticated";
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "智能周报", exact: true }).click();
      await page.waitForFunction(() => (document.querySelector("#weekly-url") as HTMLInputElement).value.includes("fixture-only"));
      assert.equal(await page.locator("#weekly-url").getAttribute("type"), "password");
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /fixture-only|mcp-gw/);
      await page.locator("#weekly-url").fill(""); // Screenshots never retain credentials, even fixtures.
      await page.screenshot({ path: `${output}/weekly-390.png`, fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("loads a linked safe profile and can recover from a deleted connection without clearing browser state manually", async () => {
    const f = await fixture();
    try {
      const { page, context } = f;
      await page.goto(`http://127.0.0.1/management?connectionId=${weeklyConnectionId}#weekly`);
      await page.waitForFunction(() => (document.querySelector("#weekly-name") as HTMLInputElement)?.value === "测试人员");
      assert.equal(await page.locator("#weekly-url").inputValue(), "");
      assert.equal(await page.getByRole("button", { name: "读取并生成预览", exact: true }).isEnabled(), true);
      await context.route("**/api/v1/weekly-reports/config?**", route => route.fulfill({ status: 404, json: { error: "weekly report connection was not found" } }));
      await page.reload();
      await page.getByRole("button", { name: "重新填写个人连接", exact: true }).click();
      assert.equal(await page.locator("#weekly-name").isEnabled(), true);
      assert.doesNotMatch(page.url(), /connectionId=/);
      assert.equal(await page.getByRole("button", { name: "读取并生成预览", exact: true }).isDisabled(), true);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("reads a seven-day project review, preserves expansion and isolates stale reads and failures", async () => {
    const f = await fixture("qa?profile=app&compare=2020-01-01");
    try {
      const { page, flags, calls } = f;
      await page.getByRole("heading", { name: "按项目查看" }).waitFor();
      assert.equal(await page.locator(".qa-day").count(), 7);
      assert.equal(await page.locator(".qa-day:enabled").count(), 2);
      assert.equal(await page.locator(".qa-project").count(), 4);
      assert.deepEqual(await page.locator(".qa-project-name").allTextContents(), ["Neewer Home", "Neewer Studio", "Neewer Mic", "Neewer Studio Tablet"]);
      assert.equal(await page.locator(".qa-project[open]").count(), 0);
      assert.doesNotMatch(await page.locator(".qa-report").innerText(), /首日未闭环清单|近期回顾|90 天|30 个采集日/);
      assert.match(await page.locator(".qa-overview-title").innerText(), /已入队.*最终投递/);
      const home = page.locator('.qa-project[data-project-id="18"]'), mic = page.locator('.qa-project[data-project-id="22"]');
      await home.locator(":scope > summary").click();
      await mic.locator(":scope > summary").focus(); await page.keyboard.press("Enter");
      assert.equal(await page.locator(".qa-project[open]").count(), 2);
      assert.equal(await home.locator(".qa-bug").count(), 2);
      await home.locator(".qa-changes > summary").click();
      assert.match(await home.locator(".qa-changes").innerText(), /#1003.*迁移后的缺陷需核实/);
      assert.match(await home.locator(".qa-changes").innerText(), /移出范围.*待核实/);
      const reads = calls.filter(call => call.path.endsWith("/recent")).length;
      await page.getByRole("button", { name: "全部 BUG", exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.qa-project[data-project-id="18"] .qa-bug').length === 3);
      assert.equal(calls.filter(call => call.path.endsWith("/recent")).length, reads, "filtering does not recollect snapshots");
      const share = await page.getByRole("link", { name: "独立页面 / 打印" }).getAttribute("href");
      assert.match(share!, /scope=[a-f0-9]{24}/); assert.match(share!, /all=1/); assert.match(share!, /date=2026-11-20/); assert.doesNotMatch(share!, /compare=/);
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "智能周报", exact: true }).click();
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "QA 日报", exact: true }).click();
      assert.equal(await page.locator(".qa-project[open]").count(), 2);
      await page.getByRole("button", { name: "展开全部", exact: true }).click();
      assert.equal(await page.locator(".qa-project[open]").count(), 4);
      await page.getByRole("button", { name: "收起全部", exact: true }).click();
      assert.equal(await page.locator(".qa-project[open]").count(), 0);
      await page.getByRole("searchbox", { name: "搜索项目或 BUG" }).fill("Mic");
      assert.equal(await page.locator(".qa-project").count(), 1);
      await page.getByRole("searchbox", { name: "搜索项目或 BUG" }).fill("");
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: `${output}/qa-1440.png`, fullPage: true });
      let release!: () => void; flags.slowQa = new Promise<void>(resolve => { release = resolve; });
      await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByRole("button", { name: "Web 日报", exact: true }).click();
      await page.getByRole("heading", { name: "QA 日报", exact: true }).waitFor();
      await page.locator(".qa-project-name").filter({ hasText: "项目管理系统" }).waitFor();
      release(); await page.waitForTimeout(100);
      assert.equal(await page.locator(".qa-project-name").filter({ hasText: "Neewer Home" }).count(), 0);
      flags.missingComparison = true; await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByText("暂无前日对比", { exact: true }).first().waitFor();
      flags.failQa = true; await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByRole("alert").waitFor(); assert.equal(await page.locator(".qa-metrics").count(), 1);
      assert.match(await page.getByRole("alert").innerText(), /仍保留上次已读取的内容/);
      flags.failQa = false; await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByRole("heading", { name: "按项目查看" }).waitFor();
      assert.equal(calls.filter(call => call.method !== "GET").length, 0, "review never invokes generation or notification APIs");
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("replaces an expired date with the recent review and switches only within the week", async () => {
    const f = await fixture("qa?date=2026-11-16");
    try {
      const { page } = f;
      await page.getByText("仅展示最近 7 天，已切换至最近可用日报", { exact: true }).waitFor();
      assert.match(await page.locator('.qa-day[aria-pressed="true"]').getAttribute("aria-label") ?? "", /2026-11-20/);
      await page.getByRole("button", { name: /^2026-11-19 / }).click();
      await page.waitForFunction(() => document.querySelector('.qa-day[aria-pressed="true"]')?.getAttribute("aria-label")?.startsWith("2026-11-19"));
      assert.match(await page.locator(".qa-overview-title").innerText(), /11月19日/);
      assert.equal(await page.locator(".qa-note").count(), 0);
      assert.equal(await page.getByRole("button", { name: /^2026-11-23 / }).isDisabled(), true);
      await page.goBack();
      await page.getByText("仅展示最近 7 天，已切换至最近可用日报", { exact: true }).waitFor();
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("orders and labels the App QA project list by the configured product sequence", async () => {
    const f = await fixture("qa");
    try {
      const { page, context } = f, view = await qaRecentView();
      const template = view.snapshot!.projects[0]!;
      view.snapshot!.projects = [
        { ...template, id: 20, name: "Studio Tablet" },
        { ...template, id: 21, name: "NCC" },
        { ...template, id: 22, name: "Mic" },
        { ...template, id: 23, name: "NEEWER Flash" },
        { ...template, id: 24, name: "Home" },
        { ...template, id: 25, name: "Teleprompter" },
        { ...template, id: 26, name: "Studio" },
      ];
      await context.route("**/api/v1/reports/qa/recent?**", route => route.fulfill({ json: view }));
      await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll(".qa-project-name").length === 7);
      assert.deepEqual(await page.locator(".qa-project-name").allTextContents(), [
        "Neewer Home", "Neewer Studio", "Neewer Flash", "Neewer Teleprompter", "Neewer Mic", "Neewer Control Center", "Neewer Studio Tablet",
      ]);
      assert.equal(await page.locator(".qa-project-name", { hasText: "(NCC)" }).count(), 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("keeps the QA frame and reading position stable while dates and snapshots refresh", async () => {
    const f = await fixture("qa");
    try {
      const { page, flags } = f;
      await page.getByRole("heading", { name: "按项目查看" }).waitFor();
      const geometry = () => page.locator(".qa-week-panel, .qa-overview, .qa-project").evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect(); return [rect.x, rect.y + scrollY, rect.width, rect.height];
      }));
      await page.getByRole("button", { name: "展开全部", exact: true }).click();
      await page.evaluate(() => scrollTo(0, 260));
      const beforeDate = await geometry(), scrollBeforeDate = await page.evaluate(() => scrollY);
      let releaseDate!: () => void;
      flags.slowQa = new Promise<void>(resolve => { releaseDate = resolve; });
      await page.getByRole("button", { name: /^2026-11-19 / }).click();
      await page.getByText("正在更新日报…", { exact: true }).waitFor();
      assert.deepEqual(await geometry(), beforeDate);
      assert.equal(await page.evaluate(() => scrollY), scrollBeforeDate);
      releaseDate(); flags.slowQa = undefined;
      await page.waitForFunction(() => document.querySelector(".qa-overview-title")?.textContent?.includes("11月19日"));
      assert.equal(await page.evaluate(() => scrollY), scrollBeforeDate);

      const beforeReload = await geometry(), scrollBeforeReload = await page.evaluate(() => scrollY);
      let releaseReload!: () => void;
      flags.slowQa = new Promise<void>(resolve => { releaseReload = resolve; });
      await page.getByRole("button", { name: "重新读取", exact: true }).evaluate(button => (button as HTMLElement).click());
      await page.getByText("正在更新日报…", { exact: true }).waitFor();
      assert.deepEqual(await geometry(), beforeReload);
      assert.equal(await page.evaluate(() => scrollY), scrollBeforeReload);
      releaseReload(); flags.slowQa = undefined;
      await page.getByRole("button", { name: "重新读取", exact: true }).waitFor();
      assert.equal(await page.evaluate(() => scrollY), scrollBeforeReload);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("pages large project lists, filters safely, and keeps geometry through folding and all four themes", async () => {
    const f = await fixture("qa");
    try {
      const { page, context } = f, view = await qaRecentView();
      const project = view.snapshot!.projects[0]!, bug = project.bugs[0]!;
      project.bugs = Array.from({ length: 45 }, (_, index) => ({ ...bug, id: 4000 + index, title: index === 0 ? "<script>长标题与外部内容</script>" : `登录回归问题 ${index}`, owner: index === 44 ? "查找负责人" : "研发人员" }));
      project.totals.active = 45; project.totals.postponed = 0;
      view.snapshot!.totals = { active: 46, regression: 1, postponed: 0, other: 0 };
      await context.route("**/api/v1/reports/qa/recent?**", route => route.fulfill({ json: view }));
      await page.getByRole("heading", { name: "按项目查看" }).waitFor();
      await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.waitForFunction(() => document.querySelector(".qa-metric-total strong")?.textContent === "47");
      const home = page.locator('.qa-project[data-project-id="18"]');
      await home.locator(":scope > summary").click();
      assert.equal(await home.locator(".qa-bug").count(), 20);
      assert.match(await home.locator(".qa-bug").first().innerText(), /<script>长标题/);
      assert.equal(await home.locator("script").count(), 0);
      await home.getByRole("button", { name: "再显示 20 条" }).click();
      assert.equal(await home.locator(".qa-bug").count(), 40);
      await home.getByRole("button", { name: "再显示 20 条" }).click();
      assert.equal(await home.locator(".qa-bug").count(), 45);
      assert.equal(await home.getByRole("button", { name: "再显示 20 条" }).count(), 0);
      assert.equal(await home.locator(".qa-bug-title").last().getAttribute("href"), "https://zentao.example.test/bug-view-4044.html");
      await page.evaluate(() => scrollTo(0, 250));
      await home.locator(":scope > summary").click();
      assert.equal(await page.evaluate(() => scrollY), 250, "folding never scrolls the header to another position");
      await page.getByRole("searchbox", { name: "搜索项目或 BUG" }).fill("查找负责人");
      await home.locator(":scope > summary").click();
      assert.equal(await home.locator(".qa-bug").count(), 1);
      await page.getByRole("searchbox", { name: "搜索项目或 BUG" }).fill("不存在的关键词");
      await page.getByText("没有匹配的项目或 BUG，试试其他关键词", { exact: true }).waitFor();
      await page.getByRole("searchbox", { name: "搜索项目或 BUG" }).fill("");
      await home.locator(":scope > summary").click();
      await page.evaluate(() => scrollTo(0, 0));
      const geometry = () => page.locator(".qa-week-panel, .qa-overview, .qa-project").evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect(); return [rect.x, rect.y + scrollY, rect.width, rect.height];
      }));
      const initial = await geometry(), colors = new Set<string>();
      for (const name of ["白昼蓝图", "暖纸青松", "深海微光", "墨夜琥珀"]) {
        await page.locator(".platform-theme > button").click();
        await page.locator(".platform-theme-grid").getByRole("button", { name, exact: true }).click();
        assert.deepEqual(await geometry(), initial, "theme does not alter layout");
        colors.add(await page.locator(".qa-overview").evaluate(node => getComputedStyle(node).backgroundColor));
      }
      assert.equal(colors.size, 4);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("shows the frozen publication report, keeps section navigation inside it, and preserves independent printing", async () => {
    const f = await fixture(`reports?id=${releaseReport.id}`);
    try {
      const { page, calls } = f;
      await page.getByRole("heading", { name: releaseReport.model.document.taskTitle, exact: true }).waitFor();
      assert.equal(await page.locator(".rd-document").count(), 0);
      const link = page.getByRole("link", { name: `打开报告（新标签页）：${releaseReport.model.document.taskTitle}`, exact: true });
      assert.equal(await link.getAttribute("target"), "_blank");
      await page.goto(`http://127.0.0.1/api/v1/test-reports/${releaseReport.id}/page`);
      await page.getByRole("navigation", { name: "报告目录" }).getByRole("link", { name: "遗留缺陷", exact: true }).click();
      assert.match(page.url(), /\/page$/);
      await page.getByRole("button", { name: "下载报告", exact: true }).click();
      assert.equal(await page.getByRole("menuitem", { name: /Word 文档/ }).getAttribute("href"), `/api/v1/test-reports/${releaseReport.id}/download?format=docx`);
      await page.keyboard.press("Escape");
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: `${output}/release-1440.png`, fullPage: true });
      for (const width of [1024, 390]) {
        await page.setViewportSize({ width, height: 1000 }); await page.screenshot({ path: `${output}/release-${width}.png`, fullPage: true });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
      await page.goto(`http://127.0.0.1/api/v1/test-reports/${releaseReport.id}/page`);
      assert.equal(await page.locator("h1").innerText(), "Neewer Home");
      await page.emulateMedia({ media: "print" });
      assert.equal(await page.locator(".rd-toolbar").isVisible(), false);
      assert.equal(await page.locator(".rd-toc").isVisible(), false);
      await page.pdf({ path: `${output}/release-print.pdf`, format: "A4", printBackground: true });
      await page.goto("http://127.0.0.1/reports/qa");
      assert.equal(await page.locator("h1").innerText(), "QA 日报");
      assert.equal(await page.locator("nav").isVisible(), false);
      await page.pdf({ path: `${output}/qa-print.pdf`, format: "A4", printBackground: true });
      assert.equal(calls.filter(call => call.method !== "GET").length, 0);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("keeps report layouts in bounds and follows the platform theme", async () => {
    const f = await fixture("qa", 390);
    try {
      const { page } = f;
      await page.getByRole("heading", { name: "按项目查看" }).waitFor();
      await page.getByRole("button", { name: "展开全部", exact: true }).click();
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: `${output}/qa-390.png`, fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const before = await page.locator(".qa-report section").first().evaluate(node => getComputedStyle(node).backgroundColor);
      await page.locator(".platform-theme > button").click();
      await page.locator(".platform-theme-grid").getByRole("button", { name: "深海微光", exact: true }).click();
      const after = await page.locator(".qa-report section").first().evaluate(node => getComputedStyle(node).backgroundColor);
      assert.notEqual(after, before);
      await page.screenshot({ path: `${output}/qa-390-ocean.png`, fullPage: true });
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("aligns report controls and adapts the QA layout to the space left by the sidebar", async () => {
    const f = await fixture("qa");
    const box = async (locator: Locator) => { const rect = await locator.boundingBox(); assert.ok(rect); return rect; };
    const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1, `${a} should align with ${b}`);
    try {
      const { page } = f;
      const settle = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.getByRole("heading", { name: "按项目查看" }).waitFor();
      await page.getByRole("button", { name: "折叠侧边栏", exact: true }).click();
      for (const width of [1440, 1024, 768, 741, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 }); await settle();
        const search = await box(page.locator(".qa-filters > input")), filter = await box(page.locator(".qa-filters > .qa-segment"));
        near(search.height, filter.height);
        if (width >= 741) near(search.y, filter.y);
        else { near(search.x, filter.x); assert.ok(filter.y >= search.y + search.height); }
        const print = await box(page.locator(".qa-heading-actions > a")), reload = await box(page.locator(".qa-heading-actions > button"));
        near(print.y + print.height / 2, reload.y + reload.height / 2);
        const arrow = await box(page.locator(".qa-project-chevron").first()), name = await box(page.locator(".qa-project-name").first());
        near(arrow.y + arrow.height / 2, name.y + name.height / 2);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
      await page.setViewportSize({ width: 768, height: 1000 });
      await page.getByRole("button", { name: "展开侧边栏", exact: true }).click(); await settle();
      const metrics = page.locator(".qa-metric > strong");
      const counts = await Promise.all([0, 1, 2, 3].map(index => box(metrics.nth(index))));
      near(counts[0]!.y, counts[1]!.y); near(counts[2]!.y, counts[3]!.y);
      assert.ok(counts[2]!.y > counts[0]!.y + counts[0]!.height, "narrow content uses two readable statistic rows");
      const dates = page.locator(".qa-day > strong");
      for (let i = 0; i < 7; i++) {
        const text = await box(dates.nth(i)), cell = await box(page.locator(".qa-day").nth(i));
        assert.ok(text.x >= cell.x && text.x + text.width <= cell.x + cell.width, "date stays inside its cell");
      }
      await page.getByRole("button", { name: "折叠侧边栏", exact: true }).click();
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "智能周报", exact: true }).click();
      await page.locator("#weekly-name").waitFor();
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 }); await settle();
        const controls = await Promise.all(["#weekly-name", "#weekly-group-select > button", "#weekly-position-select > button"].map(selector => box(page.locator(selector))));
        for (const control of controls.slice(1)) {
          near(control.height, controls[0]!.height);
          if (width >= 768) near(control.y, controls[0]!.y);
          else { near(control.x, controls[0]!.x); near(control.width, controls[0]!.width); }
        }
      }
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "发布报告", exact: true }).click();
      await page.locator(".report-opening input").waitFor();
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 }); await settle();
        const input = await box(page.locator(".report-opening input")), button = await box(page.locator(".report-opening > button"));
        near(input.height, button.height);
        if (width >= 768) near(input.y, button.y);
        else { near(input.x, button.x); near(input.width, button.width); }
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
});
