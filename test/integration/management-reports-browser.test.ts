import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { qaView, releaseReport, weeklyConnectionId, weeklyPreview } from "../helpers/report-ui-fixture.js";
import { renderQaPage } from "../../src/reporting/page.js";
import { renderTestReportPage } from "../../src/test-reports/page.js";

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
      if (await fulfillFrontend(route)) return;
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
      if (path === "/api/v1/reports/qa/history") {
        if (url.searchParams.get("profile") !== "web" && flags.slowQa) await flags.slowQa;
        const view = qaView(url.searchParams.get("profile") === "web" ? "web" : "app");
        if (flags.missingComparison) delete view.comparison;
        return route.fulfill({ status: flags.failQa ? 503 : 200, json: flags.failQa ? { error: "QA history unavailable" } : view });
      }
      if (path === `/api/v1/test-reports/${releaseReport.id}`) return route.fulfill({ json: releaseReport });
      if (path === `/api/v1/test-reports/${releaseReport.id}/page`) return route.fulfill({ contentType: "text/html", body: renderTestReportPage(releaseReport) });
      if (path === "/reports/qa") return route.fulfill({ contentType: "text/html", body: renderQaPage(qaView(), true) });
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
  it("reads frozen QA history, preserves share scope, and isolates stale reads and failures", async () => {
    const f = await fixture("qa");
    try {
      const { page, flags, calls } = f;
      await page.getByRole("heading", { name: "首日未闭环清单" }).waitFor();
      assert.match(await page.locator(".qa-report").innerText(), /待核实：#1003/);
      assert.match(await page.locator(".qa-report .meta").innerText(), /已入队.*最终投递/);
      await page.getByRole("button", { name: "包含已关闭" }).click();
      await page.getByRole("heading", { name: "全部 BUG · 3", exact: true }).waitFor();
      const share = await page.getByRole("link", { name: "独立页面 / 打印" }).getAttribute("href");
      assert.match(share!, /scope=[a-f0-9]{24}/); assert.match(share!, /all=1/); assert.match(share!, /date=2026-11-20/);
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "智能周报", exact: true }).click();
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "QA 日报", exact: true }).click();
      await page.getByRole("heading", { name: "全部 BUG · 3", exact: true }).waitFor();
      await page.screenshot({ path: `${output}/qa-1440.png`, fullPage: true });
      let release!: () => void; flags.slowQa = new Promise<void>(resolve => { release = resolve; });
      await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.locator("#qa-profile-select").getByRole("button", { name: /App 日报/ }).click();
      await page.getByRole("option", { name: "Web 日报", exact: true }).click();
      await page.getByRole("heading", { name: "Web QA 日报", exact: true }).waitFor();
      await page.getByRole("cell", { name: "项目管理系统", exact: true }).first().waitFor();
      release(); await page.waitForTimeout(100);
      assert.equal(await page.getByRole("cell", { name: "Neewer Home", exact: true }).count(), 0);
      flags.missingComparison = true; await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByText("所选对比日没有完整快照，暂不计算增减。", { exact: true }).waitFor();
      flags.failQa = true; await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByRole("alert").waitFor(); assert.equal(await page.locator(".qa-report .metrics").count(), 0);
      flags.failQa = false; await page.getByRole("button", { name: "重新读取", exact: true }).click();
      await page.getByRole("heading", { name: "首日未闭环清单" }).waitFor();
      assert.equal(calls.filter(call => call.method !== "GET").length, 0, "history never invokes generation or notification APIs");
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
  it("shows the frozen publication report, keeps section navigation inside it, and preserves independent printing", async () => {
    const f = await fixture(`reports?id=${releaseReport.id}`);
    try {
      const { page, calls } = f;
      await page.getByRole("heading", { name: "NEEWER Home 测试报告", exact: true }).waitFor();
      await page.getByRole("navigation", { name: "报告目录" }).getByRole("link", { name: "遗留缺陷", exact: true }).click();
      assert.match(page.url(), /#reports\?id=report-fixture-home$/);
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "QA 日报", exact: true }).click();
      await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "发布报告", exact: true }).click();
      await page.getByRole("heading", { name: "NEEWER Home 测试报告", exact: true }).waitFor();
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
      assert.equal(await page.locator("h1").innerText(), "App QA 日报");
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
      await page.getByRole("heading", { name: "首日未闭环清单" }).waitFor();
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
});
