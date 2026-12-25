import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { IrisSettingsService } from "../../src/ai-settings/iris-service.js";
import { MemoryIrisRepository } from "../../src/ai-settings/iris-repository.js";
import { historyItem, summary } from "../../src/zentao-bugs-events/iris-history.js";
import { aiConfig } from "../helpers/ai-fixture.js";
import { overtimeFixture } from "../helpers/overtime-fixture.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);

it("filters Iris usage by submitter and creation mode and keeps statistics admin-only", { skip: !executablePath, timeout: 45000 }, async () => {
  const fixture = await overtimeFixture();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const config = await new IrisSettingsService(new MemoryIrisRepository(), aiConfig, async () => []).read();
    const rows = ["alice", "bob"].map((account, i) => historyItem({
      submissionId: account, receivedAt: new Date().toISOString(), sha256: "", attachments: [],
      source: { submissionSource: i ? "manual_review" : "ai_one_click", severity: 3, pri: 3, productName: "Studio" },
      submitter: { name: i ? "李四" : "张三", account }, echo: !i, status: "analyzed",
      outcome: { action: "create_bug", bugId: 42 + i, title: "连接异常", attachments: [],
        bugUrl: "https://zentao.example/bug-view-" + (42 + i) + ".html" },
    }, i + 1, i ? { groupId: "earlier", restartReason: "expired" } : { groupId: account }));
    rows.push(historyItem({ submissionId: "earlier", receivedAt: new Date(Date.now() - 7200000).toISOString(),
      source: { submissionSource: "manual_review", severity: 3, pri: 3, productName: "Studio" },
      submitter: { name: "李四", account: "bob" }, sha256: "", attachments: [], status: "analyzed", decisionStatus: "expired" }));
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7500);
    await page.context().addCookies([{ name: "overtime_session", value: fixture.cookies.root!.split("=")[1]!, url: fixture.base }]);
    let writable = true;
    await page.route("**/api/v1/iris/ai-settings", route => route.fulfill({ json: { ...config, writable } }));
    let fail = true;
    await page.route("**/api/v1/iris/submissions?*", async route => {
      if (fail) {
        fail = false;
        return route.fulfill({ status: 503, json: { error: "统计暂不可用" } });
      }
      return route.fulfill({ json: summary(rows, new URL(route.request().url()).searchParams) });
    });
    await page.goto(fixture.base + "/management#iris");
    const stats = page.getByRole("button", { name: "提单统计", exact: true });
    await stats.click();
    await page.getByText("统计暂不可用").waitFor();
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await page.getByText("共 3 条 · 北京时间").waitFor();
    const mode = page.getByLabel("分析方式", { exact: true });
    assert.equal(await mode.locator("option:checked").textContent(), "全部方式");
    await mode.selectOption("ai_one_click");
    await page.getByText("共 1 条 · 北京时间").waitFor();
    await page.getByRole("button", { name: "重置筛选" }).click();
    await page.getByText("共 3 条 · 北京时间").waitFor();
    assert.equal(await mode.inputValue(), "");
    await page.getByRole("button", { name: /过期后重发 · 查看同组记录/ }).click();
    await page.getByText("共 2 条 · 北京时间").waitFor();
    await page.getByRole("button", { name: /清除分组筛选/ }).click();
    await page.getByText("共 3 条 · 北京时间").waitFor();
    const table = page.getByRole("table", { name: "人员统计" });
    await table.getByRole("button", { name: "张三" }).click();
    await page.getByText("共 1 条 · 北京时间").waitFor();
    assert.equal(await page.getByRole("link", { name: /BUG #42/ }).getAttribute("href"), "https://zentao.example/bug-view-42.html");
    await page.getByRole("button", { name: /清除人员筛选/ }).click();
    await mode.selectOption("manual_review");
    await page.getByText("共 2 条 · 北京时间").waitFor();
    await page.getByLabel("建单方式", { exact: true }).selectOption("automatic");
    await page.getByRole("link", { name: /BUG #43/ }).waitFor();
    await page.getByRole("button", { name: "提单记录", exact: true }).click();
    await page.getByText("提交总数", { exact: true }).waitFor();
    await stats.click();
    assert.equal(await mode.inputValue(), "");
    assert.equal(await page.getByLabel("建单方式", { exact: true }).inputValue(), "automatic");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.locator(".ir-usage-table").evaluate(el => el.clientWidth < el.scrollWidth && el.clientWidth <= 390));
    await page.getByRole("button", { name: "重置筛选" }).click();
    await page.getByText("共 3 条 · 北京时间").waitFor();
    writable = false;
    await page.reload();
    await page.locator(".ir-switch").waitFor();
    assert.equal(await stats.count(), 0);
  } finally {
    await browser.close();
    await fixture.close();
  }
});
