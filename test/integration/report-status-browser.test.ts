import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { releaseReport } from "../helpers/report-ui-fixture.js";
import { fulfillFrontend } from "../helpers/frontend-route.js";
import { renderTestReportPage } from "../../src/test-reports/page.js";
import type { ReportVersionEntry, TestReport } from "../../src/test-reports/types.js";

const executablePath = [chromium.executablePath(), "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);

test("three report states retain return and availability notices without shifting the reader", { skip: !executablePath }, async () => {
  const base: TestReport = { ...structuredClone(releaseReport), version: 5, approvalState: "pending-signature", supersedesReportIds: ["previous-report"] };
  base.model.document.projectName = "Neewer Studio Tablet";
  base.model.document.reportTitle = "Neewer Studio Tablet 测试报告";
  base.model.document.taskTitle = "Matter 二维码与 bin 文件上传 · 工厂版本回归";
  const returned: Partial<TestReport> = { approvalState: "returned", returnReview: {
    userId: "reviewer", displayName: "测试负责人", returnedAt: base.generatedAt, revision: 1,
    reason: "补充弱网下的设备重连证据，核对多平台参数同步结果。\n删除未合入本次版本的缺陷，并重新确认发布范围。".repeat(6),
  } };
  const states: Array<{ key: string; label: string; values: Partial<TestReport> }> = [
    { key: "pending-signature", label: "待签发", values: {} },
    { key: "pending-signature", label: "待签发", values: { invalidReason: "任务共用内容或报告覆盖的平台已变化，请重新生成报告后签发" } },
    { key: "draft", label: "草稿", values: returned },
    { key: "draft", label: "草稿", values: { ...returned, latestReportId: "new-report" } },
    { key: "pending-signature", label: "待签发", values: { latestReportId: "new-report", invalidReason: "报告范围内已有更新，请打开最新报告" } },
    { key: "signed", label: "已签发", values: { approvalState: "signed", signatures: [{ userId: "reviewer", displayName: "测试负责人", role: "admin", signedAt: base.generatedAt }] } },
    { key: "signed", label: "已签发", values: { approvalState: "signed", invalidReason: "报告覆盖的平台签发已失效，请重新生成报告" } },
  ];
  const history: ReportVersionEntry[] = [
    { id: base.id, version: 5, generatedAt: base.generatedAt, approvalState: "signed", platforms: ["ios"], signers: ["测试负责人"], isCurrent: true },
    { id: "history-1", version: 4, generatedAt: base.generatedAt, approvalState: "signed", platforms: ["android"], signers: ["测试负责人"], isCurrent: false,
      invalidReason: "任务共用内容或报告覆盖的平台已变化，请重新生成报告后签发", latestReportId: "new-report", returnReview: returned.returnReview },
  ];
  let report = structuredClone(base);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    await mkdir(".artifacts/report-status", { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/report") return route.fulfill({ contentType: "text/html", body: renderTestReportPage(report, { canSign: true, canGenerate: true }) });
      if (path === `/api/v1/test-reports/${base.id}`) return route.fulfill({ json: report });
      if (path === `/api/v1/test-reports/${base.id}/versions`) return route.fulfill({ json: history });
      if (!await fulfillFrontend(route)) await route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://report-state.test/report");
    await page.locator("[data-report-history-open]").waitFor();
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ["light", "dark"]) {
        await page.getByRole("button", { name: theme === "light" ? "亮色模式" : "暗色模式", exact: true }).click();
        const geometry = () => page.locator(".rd-verdict, .rd-people, .rd-signoff").evaluateAll(nodes => nodes.map(node => {
          const rect = node.getBoundingClientRect();
          return { top: rect.top + scrollY, width: rect.width, height: rect.height };
        }));
        const before = await geometry();
        const railHeight = await page.locator("[data-report-state-rail]").evaluate(el => el.getBoundingClientRect().height);
        for (const [index, state] of states.entries()) {
          report = { ...structuredClone(base), ...state.values, actions: { edit: false, submit: false, withdraw: false, revise: index === 2, sign: index === 0, return: index === 0 } };
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await page.waitForFunction(key => document.body.dataset.reportPageState === key, state.key);
          await page.waitForFunction(({ invalid, returned, replaced }) => {
            const detail = document.querySelector(".rd-state-rail-copy small")?.textContent ?? "";
            return detail === (replaced ? "本版仅供查阅" : invalid ? "内容已变化，请重新生成" : returned ? "请根据退回原因修订" : document.body.dataset.reportPageState === "signed" ? "签发记录已保存" : "已锁定，等待管理员签发");
          }, { invalid: Boolean(report.invalidReason), returned: Boolean(report.returnReview), replaced: Boolean(report.latestReportId) });
          await page.waitForFunction(replaced => document.querySelector(".rd-state-rail-meta a")?.getAttribute("href") === (replaced ? "/api/v1/test-reports/new-report/page" : "#report-conclusion"), Boolean(report.latestReportId));
          assert.equal(await page.locator(".rd-signoff-state > strong").innerText(), state.label);
          assert.equal(await page.locator("body").getAttribute("data-report-page-state"), state.key);
          assert.equal(await page.locator("[data-report-state-rail]").evaluate(el => el.getBoundingClientRect().height), railHeight);
          assert.ok(await page.locator(".rd-state-rail-copy strong").evaluate(el => el.scrollWidth <= el.clientWidth), "the full state label fits even at 320px");
          assert.equal(await page.locator("[data-report-sign]:enabled").count(), index === 0 ? 1 : 0);
          assert.equal(await page.locator("[data-report-revise]:enabled").count(), index === 2 ? 1 : 0);
          assert.equal(await page.locator(".rd-seal").count(), index === 5 ? 1 : 0, "an invalid signature must not display an active approval seal");
          assert.deepEqual(await geometry(), before, `${width}/${theme}/${index}: status changes must keep document geometry`);
          assert.equal(await page.locator(".rd-verdict [data-report-state]").count(), 0, "the defect overview does not repeat approval state");
          assert.doesNotMatch(await page.locator(".rd-verdict").innerText(), /已打回|已失效|已替换|打开新版|待签发/);
          const reasonText = report.returnReview?.reason || report.invalidReason;
          if (reasonText) {
            assert.equal(await page.locator(".rd-review-warning").count(), 1);
            assert.ok((await page.locator(".rd-signoff-details .rd-review-warning").textContent())?.includes(reasonText));
            assert.equal(await page.locator(".rd-signoff-details .rd-review-warning").count(), 1, "the full reason appears only in the signoff record");
          }
          assert.equal(await page.locator('a[href="/api/v1/test-reports/new-report/page"]').count(), report.latestReportId ? 1 : 0, "the sticky rail is the single replacement entry");
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if ([0, 1, 3, 4].includes(index)) await page.locator(".rd-cover").screenshot({ path: `.artifacts/report-status/cover-${width}-${theme}-${index}.png` });
          if (index === 3) {
            assert.equal(await page.locator(".rd-action-status").innerText(), "已生成新版");
            assert.match(await page.locator(".rd-signoff-summary").innerText(), /测试负责人.*打回/);
            assert.ok(await page.locator(".rd-signoff-details").evaluate(el => el.scrollHeight > el.clientHeight && el.tabIndex === 0), "long reasons remain keyboard accessible in a stable slot");
          }
          if ([1440, 390].includes(width) && [0, 1, 2, 4, 5].includes(index)) {
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({ path: `.artifacts/report-status/page-${width}-${theme}-${state.key}.png` });
          }
          if ([1440, 390].includes(width) && index === 3) {
            await page.locator("#report-conclusion").screenshot({ path: `.artifacts/report-status/signoff-${width}-${theme}.png` });
          }
        }
        await page.locator('.rd-state-rail-meta a').click();
        const position = await page.locator("[data-report-state-rail]").boundingBox();
        assert.equal(position?.y, 0, "report state remains visible when reading later chapters");
        assert.ok(await page.locator("#report-conclusion").evaluate(el => el.getBoundingClientRect().top >= document.querySelector("[data-report-state-rail]")!.getBoundingClientRect().bottom), "the state bar never covers the selected chapter");
        await page.locator("[data-report-history-open]").click();
        await page.locator(".rd-version-record").first().waitFor();
        const dialog = page.locator(".rd-history-dialog");
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
        assert.equal(await dialog.locator('.rd-version-record[data-report-state="signed"]').count(), 2);
        assert.equal(await dialog.locator('.rd-version-record[data-report-state="draft"], .rd-version-record[data-report-state="pending-signature"], .rd-version-record[data-report-state="returned"]').count(), 0);
        assert.match(await dialog.innerText(), /已替换/);
        assert.doesNotMatch(await dialog.innerText(), /草稿|待签发|退回修订/);
        await dialog.screenshot({ path: `.artifacts/report-status/history-${width}-${theme}.png` });
        const reason = dialog.locator(".rd-version-return").first();
        const bounds = await dialog.boundingBox();
        await reason.locator("summary").click();
        assert.equal(await reason.getAttribute("open"), "");
        assert.equal(await reason.locator("div").isVisible(), true);
        assert.deepEqual(await dialog.boundingBox(), bounds, "expanding the reason does not resize the history dialog");
        await page.getByRole("button", { name: "关闭报告记录", exact: true }).click();
      }
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
