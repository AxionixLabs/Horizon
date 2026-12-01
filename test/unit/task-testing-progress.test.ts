import assert from "node:assert/strict";
import { it } from "node:test";
import { platformTestingPercent, taskTestingPercent } from "../../frontend/features/testing/task-testing-progress.js";
import { workflowProfile } from "../../src/release-testing/workflow-profiles.js";
import type { WorkflowProgress, WorkflowProgressStatus } from "../../src/release-testing/types.js";

const app = workflowProfile("app");
const progress = (currentProgress: WorkflowProgress, progressPercent = 0, progressStatus: WorkflowProgressStatus = "in-progress") => ({ currentProgress, progressPercent, progressStatus });
const task = (...values: ReturnType<typeof progress>[]) => ({ linkedTargets: values.map((_, index) => String(index)), targetProgress: Object.fromEntries(values.map((value, index) => [String(index), value])) });

it("retains completed testing work when a later stage resets its local percentage", () => {
  assert.equal(platformTestingPercent(progress("to-submit"), app), 0);
  assert.equal(platformTestingPercent(progress("test-ready"), app), 0);
  assert.equal(platformTestingPercent(progress("test-running", 60), app), 20);
  for (const [finished, next] of [["test-running", "pre-release-running"], ["pre-release-running", "install-running"], ["install-running", "release-flow"]] as const) {
    assert.equal(platformTestingPercent(progress(finished, 100, "completed"), app), platformTestingPercent(progress(next), app));
  }
  assert.equal(platformTestingPercent(progress("pre-release-running", 50), app), 50);
  assert.equal(platformTestingPercent(progress("install-running", 40), app), 80);
  assert.equal(platformTestingPercent(progress("release-flow"), app), 100, "report preparation and signing cannot reset completed testing");
});

it("averages all three or five linked platforms and rounds only the final result", () => {
  assert.equal(taskTestingPercent(task(progress("test-running", 60), progress("pre-release-running", 50), progress("install-running", 40)), app), 50);
  assert.equal(taskTestingPercent(task(progress("test-running", 100), progress("pre-release-running", 60), progress("install-running", 40), progress("test-ready"), progress("release-flow")), app), 53);
  assert.equal(taskTestingPercent(task(progress("test-running", 2), progress("test-running", 2), progress("test-running", 2), progress("test-ready"), progress("test-ready")), app), 0, "per-platform rounding would incorrectly produce 1%");
  assert.equal(taskTestingPercent(task(progress("release-flow"), progress("release-flow"), progress("release-flow")), app), 100);
});

it("uses only the testing stages in each business workflow", () => {
  const web = workflowProfile("web"), productivity = workflowProfile("productivity");
  assert.equal(platformTestingPercent(progress("test-running", 65), web), 65);
  assert.equal(platformTestingPercent(progress("release-flow"), web), 100);
  assert.equal(platformTestingPercent(progress("development-running", 100, "completed"), productivity), 0);
  assert.equal(platformTestingPercent(progress("self-testing", 65), productivity), 65);
  assert.equal(platformTestingPercent(progress("pre-release-running", 80), web), 0, "an inapplicable stage must not inflate progress");
});

it("preserves paused or blocked progress without inventing completed work for missing platforms", () => {
  for (const status of ["paused", "blocked"] as const) assert.equal(platformTestingPercent(progress("pre-release-running", 50, status), app), 50);
  assert.equal(platformTestingPercent({ currentProgress: "install-running", progressStatus: "completed" }, app), 100);
  assert.equal(taskTestingPercent({ linkedTargets: ["a", "b", "a"], targetProgress: { a: progress("release-flow"), unused: progress("release-flow") } }, app), 50);
  assert.equal(taskTestingPercent({ linkedTargets: [] }, app), 0);
  assert.equal(taskTestingPercent({ linkedTargets: ["a"] }, app), 0);
  for (const invalid of [NaN, Infinity, -20]) assert.equal(platformTestingPercent(progress("test-running", invalid), app), 0);
});
