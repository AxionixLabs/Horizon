import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import test from "node:test";
import { renderTestReportDocx } from "../../src/test-reports/docx.js";
import { renderTestReportDocument } from "../../src/test-reports/document.js";
import { taskReportSources } from "../../src/test-reports/task-sources.js";
import { cloneCompatibilityMatrix, orderedCompatibilityMatrix, withDefaultCompatibility } from "../../src/release-testing/compatibility.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";

/** Read the generated OOXML package without an Office installation or a test-only dependency. */
function parts(bytes: Buffer): Map<string, string> {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0);
  const result = new Map<string, string>();
  let offset = bytes.readUInt32LE(end + 16);
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index++) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    const method = bytes.readUInt16LE(offset + 10), size = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28), extra = bytes.readUInt16LE(offset + 30), comment = bytes.readUInt16LE(offset + 32);
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nameLength);
    const local = bytes.readUInt32LE(offset + 42);
    const data = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const content = bytes.subarray(data, data + size);
    result.set(name, (method === 8 ? inflateRawSync(content) : content).toString("utf8"));
    offset += 46 + nameLength + extra + comment;
  }
  return result;
}

test("DOCX gives all report sections native styles, explicit Chinese type, lists and editable multiline content", async () => {
  const report = structuredClone(releaseReport);
  report.model.conclusion.reviewText = "第一行结论\n第二行结论\n\n补充说明 <保持原文>";
  report.model.regressionScopeText = "用户中心\n登录与注册\n\n设备连接\n蓝牙与局域网";
  report.model.requirementAttachments = [{ id: "requirement-pdf", fileName: "需求说明.pdf", size: 2048 }];
  const frozen = structuredClone(report);
  const archive = parts(await renderTestReportDocx(report)), xml = archive.get("word/document.xml")!;
  for (const section of ["一、测试结论", "二、风险及预警", "三、版本内容", "四、通用回归测试范围", "五、兼容性与适配", "六、遗留缺陷", "报告签发", "报告归档"]) {
    const block = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].find(match => match[0].includes(section))?.[0];
    assert.ok(block, section);
    assert.match(block, /w:pStyle w:val="Heading1"/);
    assert.match(block, /w:keepNext/);
    assert.match(block, /w:eastAsia="Microsoft YaHei"/);
    assert.match(block, /w:sz w:val="32"/);
  }
  assert.match(xml, /w:pStyle w:val="Title"/);
  assert.match(xml, /w:sz w:val="52"/);
  assert.match(xml, /第一行结论[\s\S]*?<w:br\/>[\s\S]*?第二行结论/);
  assert.match(xml, /补充说明 &lt;保持原文&gt;/);
  assert.match(xml, /用户中心[\s\S]*?<w:br\/>[\s\S]*?登录与注册/);
  assert.match(xml, /需求附件[\s\S]*需求说明\.pdf[\s\S]*2 KB/);
  assert.doesNotMatch(xml, /结论待补充|基础流程已验证/);
  assert.match(xml, /<w:numPr>[\s\S]*?弱网下的登录重试问题/);
  for (const style of ["ReportBody", "ReportMeta", "ReportLead", "ReportTable", "ReportCode"]) assert.match(archive.get("word/styles.xml")!, new RegExp(`w:styleId="${style}"`));
  assert.match(archive.get("word/numbering.xml")!, /w:numFmt w:val="decimal"/);
  assert.match(xml, /2026-11-20 16:00/);
  assert.match(archive.get("word/header1.xml")!, /Neewer Home/);
  assert.match(archive.get("word/footer1.xml")!, /PAGE[\s\S]*NUMPAGES/);
  assert.deepEqual(report, frozen);
});

test("DOCX uses a vertical two-column report header", async () => {
  const report = structuredClone(releaseReport);
  report.model.requirements = [
    { candidateId: "requirement-a", title: "需求甲", owner: "测试主责", testType: "版本回归", summary: "", platforms: [] },
    { candidateId: "requirement-b", title: "需求乙", owner: "测试主责", testType: "版本回归", summary: "", platforms: [] },
  ];
  const xml = parts(await renderTestReportDocx(report)).get("word/document.xml")!;
  const tables = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map(match => match[0]);
  const metadata = tables[0]!;
  assert.ok(metadata);
  // One row per metadata field: label cell on the left, value cell on the right.
  assert.equal((metadata.match(/<w:tr>/g) ?? []).length, 5);
  assert.equal((metadata.match(/<w:tc>/g) ?? []).length, 10);
  for (const label of ["任务类型", "关联需求", "任务主责", "相关人员", "生成时间"]) assert.match(metadata, new RegExp(label));
  assert.match(metadata, /2 个/);
  assert.doesNotMatch(metadata, /需求甲|需求乙|提测版本|任务名称|所属项目|任务支撑|签发状态/);
});

test("DOCX retains defect order and safe links, repeating table headers and long records without truncation", async () => {
  const report = structuredClone(releaseReport), bug = report.model.bugs[0]!;
  report.model.bugs = [
    { ...bug, id: 3, priority: 2, title: "第二优先级缺陷" },
    { ...bug, id: 1, openedAt: "2026-11-19T00:00:00Z", title: "早期缺陷", url: "javascript:alert(1)" },
    { ...bug, id: 2, openedAt: "2026-11-20T00:00:00Z", title: "长标题内容".repeat(110), url: "https://zentao.example.test/bug-view-2.html" },
  ];
  const archive = parts(await renderTestReportDocx(report)), xml = archive.get("word/document.xml")!;
  assert.ok(xml.indexOf("#2") < xml.indexOf("#1") && xml.indexOf("#1") < xml.indexOf("#3"));
  assert.ok(xml.includes("长标题内容".repeat(110)));
  const table = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].find(match => match[0].includes("问题描述"))![0];
  assert.match(table, /w:tblLayout w:type="fixed"/);
  assert.match(table, /w:tblHeader/);
  const longRow = [...table.matchAll(/<w:tr>[\s\S]*?<\/w:tr>/g)].find(match => match[0].includes("长标题内容"))![0];
  assert.doesNotMatch(longRow, /w:cantSplit\s*\//);
  assert.doesNotMatch(table, /w:trHeight/);
  const relationships = archive.get("word/_rels/document.xml.rels")!;
  assert.match(relationships, /bug-view-2.html/);
  assert.doesNotMatch(relationships, /javascript:/);
});

test("DOCX preserves current scope, omission rules and signing and correction records", async () => {
  const report = structuredClone(releaseReport);
  report.model.regressionScopeText = ""; report.model.risks = []; report.model.versionContents = []; report.model.bugs = [];
  report.model.compatibilitySystems = [{ targetId: "home-ios", platform: "ios", systemId: "ios", versionId: "ios-26", system: "iOS", version: "26" }];
  report.model.platformResults.push({ targetId: "server", platform: "server", name: "Server", progress: "install-running", status: "completed" });
  report.approvalState = "signed"; report.version = 3;
  report.signatures = [{ userId: "admin", displayName: "签发人员", role: "admin", signedAt: "2026-11-20T09:00:00Z" }];
  report.contentHistory = [{ revision: 1, userId: "admin", displayName: "修正人员", editedAt: "2026-11-20T08:30:00Z", fields: ["遗留缺陷"], removedBugIds: [1001], restoredBugIds: [1002], previousFingerprint: releaseReport.fingerprint, previousModel: releaseReport.model }];
  const xml = parts(await renderTestReportDocx(report)).get("word/document.xml")!;
  assert.match(xml, /四、兼容性与适配[\s\S]*五、遗留缺陷[\s\S]*无遗留缺陷/);
  assert.doesNotMatch(xml, /通用回归测试范围|Server|Pixel 9|iPhone 16|Android　/);
  assert.match(xml, /未配置风险说明/); assert.match(xml, /无版本内容/);
  assert.match(xml, /签发人员[\s\S]*2026-11-20 17:00/);
  assert.match(xml, /删除缺陷　#1001/); assert.match(xml, /恢复缺陷　#1002/);
  assert.match(xml, new RegExp(report.fingerprint));
});

test("configured version order survives shuffled storage and reselection through defaults, HTML and compact DOCX", async () => {
  const matrix = cloneCompatibilityMatrix().filter(system => system.id === "android");
  matrix[0]!.versions.reverse();
  const original = structuredClone(matrix), expected = ["10", "11", "12", "13", "14", "15", "16", "17"];
  const platforms = [{ targetId: "android", platform: "android" as const, name: "Android", progress: "release-flow", status: "completed" }];
  const task = { submissions: { android: { version: "3.0" } }, testing: { android: { compatibilityVersionIds: ["android-17", "android-12", "android-16", "android-11", "android-15", "android-14", "android-13", "android-10"] } } };
  const sources = taskReportSources(task, platforms, matrix);
  assert.deepEqual(orderedCompatibilityMatrix(matrix)[0]!.versions.map(version => version.label), expected);
  assert.deepEqual(sources.systems.map(system => system.version), expected);
  const defaults = withDefaultCompatibility(undefined, [{ id: "android", platform: "android", kind: "app", name: "Android", enabled: true }], matrix);
  assert.deepEqual(defaults.android!.compatibilityVersionIds, expected.map(version => `android-${version}`));
  const report = structuredClone(releaseReport);
  report.model.platformResults = platforms; report.model.compatibilitySystems = sources.systems;
  const html = renderTestReportDocument(report);
  assert.deepEqual([...html.matchAll(/data-report-system-version="([^"]+)"/g)].map(match => match[1]), expected);
  const xml = parts(await renderTestReportDocx(report)).get("word/document.xml")!;
  const compact = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].find(match => match[0].includes("系统及版本"))![0];
  assert.equal([...compact.matchAll(/<w:tr>/g)].length, 2, "eight versions occupy one platform row plus the header");
  assert.match(compact, /Android　10 · 11 · 12 · 13 · 14 · 15 · 16 · 17/);
  assert.deepEqual(matrix, original, "sorting must not mutate the settings catalog");
  matrix[0]!.versions.forEach(version => { version.sortOrder = 17 - Number(version.label); });
  assert.deepEqual(taskReportSources(task, platforms, matrix).systems.map(system => system.version), [...expected].reverse(), "custom configured order takes precedence over numeric version order");
});
