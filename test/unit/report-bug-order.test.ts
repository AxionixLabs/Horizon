import assert from "node:assert/strict";
import test from "node:test";
import { sortedReportBugs } from "../../src/test-reports/presentation.js";
import { renderTestReportDocument } from "../../src/test-reports/document.js";
import { renderTestReportMarkdown } from "../../src/test-reports/page.js";
import { releaseReport } from "../helpers/report-ui-fixture.js";

test("report defects sort by priority, newest creation time and descending ID, with unclassified defects last", () => {
  const bug = releaseReport.model.bugs[0]!;
  const bugs = [
    { ...bug, id: 4101, priority: 1, openedAt: "2026-11-20T02:00:00Z" },
    { ...bug, id: 4401, priority: 4, openedAt: "2026-11-26T02:00:00Z" },
    { ...bug, id: 4901, priority: 0, openedAt: "2026-11-26T02:00:00Z" },
    { ...bug, id: 4102, priority: 1, openedAt: "2026-11-25T10:00:00+08:00" },
    { ...bug, id: 4201, priority: 2, openedAt: "2026-11-26T02:00:00Z" },
    { ...bug, id: 4103, priority: 1, openedAt: "2026-11-25T02:00:00Z" },
    { ...bug, id: 4301, priority: 3, openedAt: "2026-11-26T02:00:00Z" },
    { ...bug, id: 4902, priority: 99, openedAt: "2026-11-26T02:00:00Z" },
    { ...bug, id: 4105, priority: 1, openedAt: "" },
    { ...bug, id: 4106, priority: 1, openedAt: "invalid" },
  ];
  const frozen = structuredClone(bugs);
  assert.deepEqual(sortedReportBugs(bugs).map(item => item.id), [4103, 4102, 4101, 4106, 4105, 4201, 4301, 4401, 4902, 4901]);
  assert.deepEqual(bugs, frozen);
});

test("HTML and Markdown share defect order regardless of assessment and preserve the frozen snapshot", () => {
  const report = structuredClone(releaseReport), bug = report.model.bugs[0]!;
  report.model.bugs = [
    { ...bug, id: 101, priority: 2, openedAt: "2026-11-26T00:00:00Z" },
    { ...bug, id: 102, priority: 1, openedAt: "2026-11-20T00:00:00Z" },
    { ...bug, id: 103, priority: 1, openedAt: "2026-11-25T00:00:00Z" },
    { ...bug, id: 104, priority: 0, openedAt: "2026-11-26T00:00:00Z" },
  ];
  const order = () => ({
    html: [...renderTestReportDocument(report).matchAll(/data-report-bug="(\d+)"/g)].map(match => Number(match[1])),
    markdown: [...renderTestReportMarkdown(report).matchAll(/^\| \[#(\d+)\]/gm)].map(match => Number(match[1])),
  });
  const expected = { html: [103, 102, 101, 104], markdown: [103, 102, 101, 104] };
  assert.deepEqual(order(), expected);
  report.bugReviews = [{ bugId: 103, decision: "not-fixing", reason: "下版本处理", userId: "admin", displayName: "管理员", reviewedAt: "2026-11-26T02:00:00Z" }];
  const frozen = structuredClone(report);
  assert.deepEqual(order(), expected);
  assert.deepEqual(report, frozen);
});
