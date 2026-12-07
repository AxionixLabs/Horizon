import assert from "node:assert/strict";
import test from "node:test";
import { createTestReportExporter, reportExportFormat } from "../../src/test-reports/export.js";
import { createTestReportsModule } from "../../src/test-reports/module.js";
import { InMemoryTestReportRepository } from "../../src/test-reports/repository.js";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { createRelayApplication } from "../../src/application.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";

test("download format validation only accepts supported report formats", () => {
  assert.equal(reportExportFormat("pdf"), undefined);
  assert.equal(reportExportFormat(null), undefined);
  assert.equal(reportExportFormat("pages"), undefined);
});

test("download responses keep frozen content, correct MIME and safe filenames; export failures stay actionable", async () => {
  const repository = new InMemoryTestReportRepository();
  await repository.saveReport(releaseReport);
  const exporter = createTestReportExporter();
  const app = createRelayApplication([createTestReportsModule({ repository, releaseRepository: new InMemoryReleaseTestingRepository(), exporter: {
    async export(report, format) {
      const { signingBlockedReason, invalidReason, actions: _actions, signatureStatus: _signatureStatus, ...frozen } = report;
      assert.match(signingBlockedReason!, /原任务已删除/);
      assert.match(invalidReason!, /原任务已删除/);
      assert.deepEqual(frozen, releaseReport);
      return exporter.export(report, format);
    },
  } })]);
  await app.initialize();
  const request = (format: string, id = releaseReport.id) => app.http.resolve("GET", `/api/v1/test-reports/${id}/download`)!.handle({ method: "GET", url: new URL(`http://localhost/api/v1/test-reports/${id}/download${format ? `?format=${format}` : ""}`), headers: {}, body: undefined });
  try {
    for (const format of ["docx", "md"]) {
      const response = await request(format);
      assert.equal(response.status, 200);
      assert.match(response.headers!["content-disposition"]!, new RegExp(`\\.${format}`));
      assert.match(response.headers!["content-disposition"]!, /filename\*=UTF-8''/);
      const chunks: Uint8Array[] = [];
      for await (const chunk of response.body as AsyncIterable<Uint8Array>) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      assert.equal(response.headers!["content-length"], String(bytes.length));
      if (format === "docx") {
        assert.equal(bytes.subarray(0, 2).toString(), "PK");
        assert.match(response.headers!["content-type"]!, /wordprocessingml/);
      } else assert.match(bytes.toString(), /测试结论[\s\S]*iOS[\s\S]*Android/);
    }
    assert.equal((await request("html")).status, 400);
    assert.equal((await request("pages")).status, 400);
    assert.equal((await request("md", "missing-report")).status, 404);
    const failure = await request("");
    assert.equal(failure.status, 400);
    assert.deepEqual(failure.body, { error: "支持下载 DOCX、Markdown 和合规归档包" });
    assert.equal((await request("pdf")).status, 400);
    assert.deepEqual(await repository.findReport(releaseReport.id), releaseReport);
  } finally { await app.dispose(); }
});
