import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createRelayApplication } from "../../src/application.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { createNeewerHomeRuleSet } from "../../src/test-reports/rules.js";
import { TestReportService } from "../../src/test-reports/service.js";
import { createConfiguredTestReportsModule, createTestReportsModule } from "../../src/test-reports/module.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";

test("Neewer Home report freezes requirement rules and unresolved ZenTao BUGs", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  const releaseService = new ReleaseTestingService(releaseRepository);
  const project = await releaseService.createProject({ name: "Neewer Home", owner: "测试主责", targets: ["app-neewer-home-android", "app-neewer-home-ios"] });
  const candidate = await releaseService.createCandidate({ projectId: project.id, title: "Home 2.1.8 / 2.2.4 测试", owner: "测试主责", testSupports: ["支撑一"], developers: ["研发一"] });
  const reportRepository = new InMemoryTestReportRepository([createNeewerHomeRuleSet()]);
  const service = new TestReportService(reportRepository, releaseRepository, {
    baseUrl: "http://zentao.test/zentao/",
    async bugs(productId) {
      assert.equal(productId, 18);
      return [
        { id: 1001, product: 18, title: "登录页异常", priority: 1, severity: 1, status: "active", resolution: "", owner: "开发一", openedAt: Date.parse("2026-11-18T10:00:00+08:00") },
        { id: 1002, product: 18, title: "已解决问题", priority: 2, severity: 2, status: "resolved", resolution: "fixed", owner: "开发二", openedAt: Date.parse("2026-11-17T10:00:00+08:00") },
      ];
    },
  });

  const report = await service.generate(candidate.id);
  assert.equal(report.projectName, "Neewer Home");
  assert.equal(report.model.document.clientVersions.join(" / "), "Android V2.1.8 / iOS V2.2.4");
  assert.equal(report.model.versionContents.length, 3);
  assert.equal(report.model.regressionScope.length, 9);
  assert.equal(report.model.compatibilityTargets.length, 6);
  assert.deepEqual(report.model.bugs.map(item => item.id), [1001]);
  assert.equal(report.model.conclusion.status, "pending");
  assert.equal(report.fingerprint.length, 64);
  assert.match(report.model.dataQualityWarnings.join("\n"), /34/);
  const repeated = await service.generate(candidate.id);
  assert.equal(repeated.id, report.id);
  assert.equal(repeated.fingerprint, report.fingerprint);
});

test("report generation stops when ZenTao cannot provide unresolved BUGs", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  const releaseService = new ReleaseTestingService(releaseRepository);
  const project = await releaseService.createProject({ name: "Neewer Home", owner: "测试主责", targets: ["app-neewer-home-android"] });
  const candidate = await releaseService.createCandidate({ projectId: project.id, title: "Home smoke", owner: "测试主责" });
  const service = new TestReportService(new InMemoryTestReportRepository(), releaseRepository, {
    baseUrl: "http://zentao.test/zentao/",
    async bugs() { throw new Error("timeout"); },
  });
  await assert.rejects(service.generate(candidate.id), /禅道未解决 BUG 查询失败/);
});

test("report renderers and HTTP routes expose one frozen report", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  const releaseService = new ReleaseTestingService(releaseRepository);
  const project = await releaseService.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android"] });
  const candidate = await releaseService.createCandidate({ projectId: project.id, title: "Home route test", owner: "主责" });
  const repository = new InMemoryTestReportRepository([createNeewerHomeRuleSet()]);
  const source = { baseUrl: "https://zentao.test/", async bugs() {
    return [{ id: 7, product: 18, title: "缺陷", priority: 1, severity: 1, status: "active" as const, resolution: "", owner: "开发", openedAt: Date.now() }];
  } };
  const app = createRelayApplication([createTestReportsModule({ repository, releaseRepository, zentao: source })]);
  await app.initialize();

  const rules = await app.http.resolve("GET", "/api/v1/test-reports/rules")!.handle({ method: "GET", url: new URL("http://localhost/api/v1/test-reports/rules"), headers: {}, body: undefined });
  assert.equal(rules.status, 200);
  const generated = await app.http.resolve("POST", "/api/v1/test-reports")!.handle({ method: "POST", url: new URL("http://localhost/api/v1/test-reports"), headers: {}, body: { candidateId: candidate.id } });
  assert.equal(generated.status, 201);
  const report = generated.body as Awaited<ReturnType<TestReportService["generate"]>>;
  assert.match(renderTestReportPage(report), /NEEWER Home|Neewer Home/);
  assert.match(renderTestReportMarkdown(report), /报告指纹/);

  const page = await app.http.resolve("GET", `/api/v1/test-reports/${report.id}/page`)!.handle({ method: "GET", url: new URL(`http://localhost/api/v1/test-reports/${report.id}/page`), headers: {}, body: undefined });
  assert.equal(page.contentType, "text/html");
  const download = await app.http.resolve("GET", `/api/v1/test-reports/${report.id}/download`)!.handle({ method: "GET", url: new URL(`http://localhost/api/v1/test-reports/${report.id}/download?format=md`), headers: {}, body: undefined });
  assert.equal(download.status, 200);
  const chunks: Uint8Array[] = [];
  for await (const chunk of download.body as AsyncIterable<Uint8Array>) chunks.push(chunk);
  assert.match(Buffer.concat(chunks).toString("utf8"), /测试结论/);
  const missing = await app.http.resolve("GET", "/api/v1/test-reports/not-found")!.handle({ method: "GET", url: new URL("http://localhost/api/v1/test-reports/not-found"), headers: {}, body: undefined });
  assert.equal(missing.status, 404);
  await app.dispose();

  const configured = createConfiguredTestReportsModule({ qaReport: undefined }, { releaseRepository });
  assert.equal(configured.name, "test-reports");
});

test("seeds one deterministic full workflow simulation when enabled", async () => {
  const releaseRepository = new InMemoryReleaseTestingRepository();
  const app = createRelayApplication([createTestReportsModule({ releaseRepository, seedSimulation: true })]);
  await app.initialize();

  const projects = await releaseRepository.listProjects();
  const candidates = await releaseRepository.listCandidates();
  const candidate = candidates.find(item => item.id === "demo-neewer-home-full-flow");
  assert.equal(projects.find(item => item.name === "Neewer Home")?.id, "project-neewer-home");
  assert.equal(candidate?.currentProgress, "release-ready");
  assert.equal(candidate?.progressStatus, "completed");
  assert.equal(Object.values(candidate?.checkpoints ?? {}).every(checkpoint => checkpoint.status === "passed"), true);
  assert.equal((await releaseRepository.listAttachments(candidate?.id)).length, 1);
  assert.equal((await releaseRepository.listEvidence(candidate?.id)).length, 7);

  await app.dispose();
});
