import assert from "node:assert/strict";
import test from "node:test";
import { createRelayApplication } from "../../src/application.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { createConfiguredTestReportsModule } from "../../src/test-reports/module.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { renderTestReportMarkdown, renderTestReportPage } from "../../src/test-reports/page.js";
import type { TestReport } from "../../src/test-reports/types.js";
import { flowActor } from "../helpers/release-flow-http.js";
import { prepareTaskStage, seedReleaseTargets } from "../helpers/release-testing-fixture.js";

test("configured reports resolve Chinese owner names before freezing and reject incomplete user lookups", async t => {
  const tasks = new InMemoryReleaseTestingRepository();
  await seedReleaseTargets(tasks);
  const at = new Date().toISOString();
  await tasks.savePersonnel([{ id: "owner", name: "主责", userId: "owner-user", enabled: true, createdAt: at, updatedAt: at }]);
  const service = new ReleaseTestingService(tasks);
  const project = await service.createProject({ name: "Neewer Home", owner: "主责", targets: ["app-neewer-home-android"] });
  const task = await service.createCandidate({ projectId: project.id, title: "中文负责人", owner: "主责", assignees: { ownerId: "owner", supportIds: [], relatedIds: [] }, linkedTargets: ["app-neewer-home-android"] });
  await prepareTaskStage(service, task.id, { progress: "release-flow" });
  const reports = new InMemoryTestReportRepository();
  let failUsers = false, directoryName = "王工", logins = 0, userQueries = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://zentao.example.test");
    if (url.pathname.endsWith("/users/login")) {
      logins++;
      return Response.json({ status: "success", token: `session-${logins}` });
    }
    assert.equal(new Headers(init?.headers).get("token"), `session-${logins}`);
    if (url.pathname.endsWith("/products/18/bugs")) {
      return Response.json({ status: "success", bugs: ["wang", { account: "li", name: "李工" }, { account: "zhang", realname: "张工" }, "unknown", ""].map((assignedTo, index) => ({
        id: index + 1, product: 18, title: `遗留问题 ${index + 1}`, pri: 2, status: "active", assignedTo, openedDate: "2026-11-28 10:00:00",
      })) });
    }
    assert.ok(url.pathname.endsWith("/users"));
    userQueries++;
    const secondPage = url.searchParams.get("pageID") === "2";
    if (failUsers && secondPage) return new Response("private upstream error", { status: 500 });
    return Response.json({ status: "success", pager: { pageTotal: 2 }, users: secondPage
      ? [{ id: 2, account: "wang", realname: directoryName }]
      : [{ id: 1, account: "wang-other", realname: "其他人员" }] });
  });
  const app = createRelayApplication([createConfiguredTestReportsModule({ qaReport: {
    enabled: false, baseUrl: "https://zentao.example.test/", token: "", account: "reader", password: "test-password", products: ["18"],
  } }, { releaseRepository: tasks, repository: reports })]);
  await app.initialize();
  t.after(() => app.dispose());
  const generate = () => app.http.resolve("POST", "/api/v1/test-reports")!.handle({ method: "POST", url: new URL("http://localhost/api/v1/test-reports"),
    headers: {}, principal: flowActor(), body: { candidateId: task.id, targetIds: task.linkedTargets } });
  const response = await generate();
  assert.equal(response.status, 201);
  const report = response.body as TestReport;
  assert.deepEqual(report.model.bugs.map(bug => bug.owner), ["王工", "李工", "张工", "unknown", ""]);
  assert.equal(userQueries, 2);
  assert.match(renderTestReportPage(report), /王工/);
  assert.match(renderTestReportMarkdown(report), /王工/);
  assert.doesNotMatch(renderTestReportMarkdown(report), /wang|其他人员/);

  failUsers = true;
  const failed = await generate();
  assert.equal(failed.status, 503);
  assert.doesNotMatch(JSON.stringify(failed.body), /private upstream error|test-password/);
  assert.equal((await reports.listTaskReportRecords(task.id)).length, 1);
  failUsers = false;
  assert.equal(((await generate()).body as TestReport).id, report.id);
  directoryName = "王小明";
  const regenerated = (await generate()).body as TestReport;
  assert.notEqual(regenerated.id, report.id);
  assert.equal(regenerated.model.bugs[0]?.owner, "王小明");
  assert.equal((await reports.findReport(report.id))?.model.bugs[0]?.owner, "王工");
  assert.equal(logins, 4);
});
