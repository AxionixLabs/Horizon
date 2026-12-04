import assert from "node:assert/strict";
import { it } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { renderTestReportDocx } from "../../src/test-reports/docx.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import { reportTaskTypeLabel } from "../../src/test-reports/presentation.js";
import { renderReportRequirements } from "../../src/test-reports/view/requirements.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";

it("maps mixed types to requirements in HTML, Markdown and Word without changing the frozen report", async () => {
  const report = structuredClone(releaseReport);
  report.model.document.testType = "系统兼容、测试资源管理";
  report.model.requirements = [
    { candidateId: "requirement-a", title: "兼容验证", owner: "主责甲", testType: "系统兼容", summary: "", platforms: [
      { targetId: "android", platform: "android", version: "1.3.0", progress: "release-flow", status: "completed" },
      { targetId: "ios", platform: "ios", version: "1.3.0", progress: "release-flow", status: "completed" },
    ] },
    { candidateId: "requirement-b", title: "设备资源完善", owner: "主责乙", testType: "测试资源管理", summary: "", platforms: [
      { targetId: "android", platform: "android", version: "1.3.1", progress: "release-flow", status: "completed" },
    ] },
  ];
  const frozen = structuredClone(report);
  const html = renderTestReportPage(report), scope = renderReportRequirements(report);
  assert.match(html, /class="rd-eyebrow">2 类任务</);
  assert.doesNotMatch(html, /系统兼容、测试资源管理/);
  assert.equal(scope.match(/class="rd-requirement-type"/g)?.length, 3, "each platform row carries its requirement type");
  assert.equal(scope.match(/主责甲/g)?.length, 2);
  assert.doesNotMatch(scope, /rowspan=/, "requirement and owner cells stay independent per platform row");
  assert.match(scope, /设备资源完善<\/a><small[^>]*>测试资源管理<\/small>/);
  const markdown = renderTestReportMarkdown(report);
  assert.match(markdown, /\| 任务类型 \| 2 类任务 \|/);
  assert.match(markdown, /兼容验证<br>系统兼容\]\([^)]*requirement-a[^)]*\) \| 主责甲 \| Android · 1.3.0 \| 内测已完成 \|/);
  assert.match(markdown, /兼容验证<br>系统兼容\]\([^)]*requirement-a[^)]*\) \| 主责甲 \| iOS · 1.3.0 \| 内测已完成 \|/);
  assert.equal(markdown.match(/兼容验证<br>系统兼容/g)?.length, 2, "Markdown keeps one requirement row per platform");
  assert.match(markdown, /设备资源完善<br>测试资源管理\]\([^)]*requirement-b[^)]*\) \| 主责乙/);
  const xml = strFromU8(unzipSync(await renderTestReportDocx(report))["word/document.xml"]!);
  assert.match(xml, /2 类任务/);
  const requirementTable = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].find(match => match[0].includes("需求 / 类型"))?.[0];
  assert.ok(requirementTable);
  assert.doesNotMatch(requirementTable, /w:vMerge/, "requirement and owner cells stay independent per platform row");
  const cells = [...xml.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(match => match[0]);
  assert(cells.some(cell => /兼容验证[\s\S]*<w:br\/>[\s\S]*系统兼容/.test(cell)));
  assert(cells.some(cell => /设备资源完善[\s\S]*<w:br\/>[\s\S]*测试资源管理/.test(cell)));
  assert.deepEqual(report, frozen, "rendering does not rewrite snapshots or fingerprints");
});

it("keeps a common type concise and renders single-task reports from their own snapshot", () => {
  const model = structuredClone(releaseReport.model);
  assert.equal(reportTaskTypeLabel(model), model.document.testType);
  model.requirements = ["a", "b"].map(candidateId => ({ candidateId, title: candidateId, owner: "主责", testType: "系统兼容", summary: "", platforms: [] }));
  assert.equal(reportTaskTypeLabel(model), "系统兼容");
  model.requirements.pop();
  assert.equal(reportTaskTypeLabel(model), "系统兼容");
});

it("escapes requirement metadata while keeping task links separate from types", () => {
  const report = structuredClone(releaseReport);
  report.model.requirements = [{ candidateId: 'task"&', title: '<img src=x onerror=alert(1)>', owner: "主责", testType: "<script>", summary: "", platforms: [
    { targetId: "android", platform: "android", progress: "release-flow", status: "completed" },
  ] }];
  const html = renderReportRequirements(report);
  assert.match(html, /task%22%26/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /class="rd-requirement-type">&lt;script&gt;<\/small>/);
  assert.doesNotMatch(html, /<script>|<img src=x/);
});
