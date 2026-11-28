import assert from "node:assert/strict";
import test from "node:test";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { REGRESSION_SCOPE_MAX_LENGTH } from "../../src/release-testing/project-regression.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { OwnerReportFixture as TestReportService } from "../helpers/owner-report-fixture.js";
import { createNeewerHomeRuleSet } from "../../src/test-reports/rules.js";
import { taskReportSources } from "../../src/test-reports/task-sources.js";
import { compatibilityTable, groupReportCompatibility } from "../../src/test-reports/compatibility.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import { renderTestReportDocx } from "../../src/test-reports/docx.js";
import { advanceTask, prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { createRelayApplication } from "../../src/application.js";
import { createReleaseTestingModule } from "../../src/release-testing/module.js";

test("regression endpoint declares admin permission and validates free-text input", async () => {
  const repository = new InMemoryReleaseTestingRepository(), tasks = new ReleaseTestingService(repository);
  const project = await tasks.createProject({ name: "Project", owner: "主责" });
  const app = createRelayApplication([createReleaseTestingModule(repository)]);
  try {
    const path = `/api/v1/management/projects/${project.id}/regression-scope`, route = app.http.resolve("PATCH", path)!;
    assert.equal(route.access, "authenticated"); assert.deepEqual(route.requiredPermissions, ["project:manage"]);
    const request = (body: unknown) => route.handle({ method: "PATCH", url: new URL(path, "http://localhost"), headers: {}, body });
    for (const content of [null, 5, {}, "x".repeat(REGRESSION_SCOPE_MAX_LENGTH + 1)]) assert.equal((await request({ content })).status, 400);
    assert.equal((await request({ content: "" })).status, 200);
    assert.equal((await tasks.board()).projects[0]?.regressionScope, "");
  } finally { await app.dispose(); }
});

test("project regression is persisted as free text; Home and Studio have no code defaults", async () => {
  const repository = new InMemoryReleaseTestingRepository(), service = new ReleaseTestingService(repository);
  for (const name of ["Neewer Home", "Neewer Studio"]) {
    const project = await service.createProject({ name, owner: "主责" });
    assert.equal(project.regressionScope, undefined);
    const content = "自定义回归 <script>\r\n\r\n任意段落，不拆模块";
    await service.updateProject(project.id, { regressionScope: content });
    await service.renameProject(project.id, `${name} renamed`);
    const restarted = new ReleaseTestingService(repository);
    assert.equal((await restarted.board()).projects.find(item => item.id === project.id)?.regressionScope, content.replaceAll("\r\n", "\n"));
    await assert.rejects(service.updateProject(project.id, { regressionScope: "x".repeat(REGRESSION_SCOPE_MAX_LENGTH + 1) }), /最多/);
    await assert.rejects(service.updateProject(project.id, { regressionScope: null as unknown as string }), /文字/);
    await service.updateProject(project.id, { regressionScope: "   " });
    assert.equal((await restarted.board()).projects.find(item => item.id === project.id)?.regressionScope, "");
  }
});

for (const projectName of ["Neewer Home", "Neewer Studio"]) test(`${projectName} reports freeze project text and selected task systems, never old report facts`, async () => {
  const repository = new InMemoryReleaseTestingRepository(), tasks = new ReleaseTestingService(repository);
  await tasks.saveTargets([
    { id: "ios", name: projectName, platform: "ios", kind: "app", enabled: true },
    { id: "android", name: projectName, platform: "android", kind: "app", enabled: true },
  ]);
  const project = (await tasks.board()).projects[0]!;
  const scope = "任意内容 <script>alert(1)</script>\n\n第二段\n保留换行";
  await tasks.updateProject(project.id, { regressionScope: scope });
  const task = await tasks.createCandidate({ projectId: project.id, title: "本次回归", owner: "主责", linkedTargets: ["ios", "android"] });
  await tasks.updateCandidate(task.id, { requirement: { source: "text", summary: "本次需求" },
    submissions: { ios: { version: "3.0" }, android: { version: "4.0" } },
    testing: { ios: { compatibilityVersionIds: ["ios-26"] }, android: { compatibilityVersionIds: ["android-16", "android-17"] } } });
  await prepareTaskStage(tasks, task.id, { progress: "install-running", progressStatus: "completed" });
  await advanceTask(tasks, task.id, {});
  const rules = createNeewerHomeRuleSet(); rules.projectName = projectName; rules.zentaoProductId = projectName === "Neewer Home" ? 18 : 19;
  rules.clientVersions = ["历史版本"]; rules.versionContents = [{ title: "历史需求", source: "manual" }]; rules.regressionScope = [{ module: "历史范围", points: "忽略" }];
  rules.riskWarnings = ["历史风险"]; rules.compatibilityTargets = [{ platform: "ios", deviceType: "历史设备", model: "历史机型", systemVersion: "旧系统", enabled: true }];
  const reports = new TestReportService(new InMemoryTestReportRepository([rules]), repository, { baseUrl: "https://zentao.test", async bugs(id) { assert.equal(id, rules.zentaoProductId); return []; } });
  const report = await reports.generate(task.id);
  assert.equal(report.model.regressionScopeText, scope);
  assert.deepEqual(report.model.compatibilitySystems?.map(item => item.versionId), ["ios-26", "android-16", "android-17"]);
  assert.deepEqual(report.model.document.clientVersions, ["iOS 3.0", "Android 4.0"]);
  assert.deepEqual(report.model.versionContents, [{ title: "本次需求", source: "requirements" }]);
  assert.doesNotMatch(JSON.stringify(report.model), /历史/);
  const html = renderTestReportPage(report), markdown = renderTestReportMarkdown(report);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/); assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /兼容系统/); assert.match(markdown, /\| iOS \| 26 \|/); assert.match(markdown, /第二段\n保留换行/);
  assert.ok((await renderTestReportDocx(report)).length > 1000);
  assert.equal(compatibilityTable(groupReportCompatibility(report.model)[0]!).summary, "1 个系统版本");
  assert.equal((await reports.generate(task.id)).id, report.id);
  await tasks.updateProject(project.id, { regressionScope: "新范围" });
  const second = await reports.generate(task.id);
  assert.notEqual(second.id, report.id);
  assert.equal((await reports.getReport(report.id)).model.regressionScopeText, scope);
  await tasks.updateProject(project.id, { regressionScope: "" });
  const cleared = await reports.generate(task.id);
  // The hidden editor allows adding a scope; the published document still omits an empty scope.
  assert.doesNotMatch(renderTestReportPage(cleared).split("</main>")[0]!, /report-scope|回归范围|未配置通用/);
  assert.doesNotMatch(renderTestReportMarkdown(cleared), /通用回归/);
  assert.ok((await renderTestReportDocx(cleared)).length > 1000);
});

test("matrix resolution flags unavailable selections without inventing tested devices", () => {
  const task = { submissions: {}, testing: { ios: { compatibilityVersionIds: ["ios-26", "ios-26", "wrong-platform", "deleted"] } } } as Parameters<typeof taskReportSources>[0];
  const platforms = [{ targetId: "ios", platform: "ios", name: "iOS", progress: "install-running", status: "completed" }, { targetId: "android", platform: "android", name: "Android", progress: "install-running", status: "completed" }] as Parameters<typeof taskReportSources>[1];
  const data = taskReportSources(task, platforms, [{ id: "ios", label: "iOS", enabled: false, category: "mobile", sortOrder: 0, targetPlatforms: ["ios"], versions: [{ id: "ios-26", label: "26", enabled: true, sortOrder: 0 }] }]);
  assert.equal(data.systems.length, 1);
  assert.match(data.warnings.join("\n"), /已停用/); assert.match(data.warnings.join("\n"), /无法在当前矩阵中解析/); assert.doesNotMatch(data.warnings.join("\n"), /尚未选择/);
});

test("unconfigured platforms do not produce missing compatibility warnings, while configured unselected systems do", () => {
  const platforms: Parameters<typeof taskReportSources>[1] = [
    { targetId: "ios", platform: "ios", name: "iOS", progress: "test-running", status: "in-progress" },
    { targetId: "server", platform: "server", name: "Server", progress: "test-running", status: "in-progress" },
    { targetId: "ai", platform: "ai", name: "AI", progress: "test-running", status: "in-progress" },
  ];
  const matrix: Parameters<typeof taskReportSources>[2] = [
    { id: "ios", label: "iOS", enabled: true, category: "mobile", sortOrder: 0, targetPlatforms: ["ios"], versions: [{ id: "ios-26", label: "26", enabled: true, sortOrder: 0 }] },
    { id: "ai", label: "AI", enabled: true, category: "desktop", sortOrder: 1, targetPlatforms: ["ai"], versions: [] },
  ];
  const data = taskReportSources({ submissions: { ios: { version: "1" }, server: { version: "2" }, ai: { version: "3" } } }, platforms, matrix);
  assert.deepEqual(data.warnings, ["iOS 测试方案尚未选择兼容系统。"]);
  assert.deepEqual(data.clientVersions, ["iOS 1", "Server 2", "AI 3"]);
  assert.deepEqual(data.systems, []);
});
