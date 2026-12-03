import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseFlowHttp } from "../helpers/release-flow-http.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { TASK_TYPE_OPTIONS, TASK_TYPES } from "../../src/release-testing/task-types.js";
import type { DeliveryProject, ReleaseCandidate, TaskType, WorkflowBoard } from "../../src/release-testing/types.js";
import { initialTaskDraft, reconcileTaskDraft, selectTaskProject, selectTaskType, taskFormData } from "../../frontend/features/testing/new-task-model.js";
import { prepareTaskStage } from "../helpers/release-testing-fixture.js";
import { assignmentContent } from "../../src/release-testing/assignment-notice.js";
import type { TestReport } from "../../src/test-reports/types.js";

it("preserves all persisted type values exactly once and supplies a distinct classification description", () => {
  const legacy = ["需求测试", "系统兼容", "插件集成", "版本回归", "缺陷验证", "线上问题", "自动化测试", "AI 测试建设", "测试工具建设", "测试环境建设", "测试资源管理", "测试规范建设", "测试资产建设", "技术预研", "其他"];
  assert.deepEqual(TASK_TYPES, legacy);
  assert.equal(new Set(TASK_TYPE_OPTIONS.map(option => option.value)).size, legacy.length);
  assert(TASK_TYPE_OPTIONS.every(option => option.label === option.value && option.group && option.description.length > 0));
});

it("uses the same business defaults in the form and API, preserves explicit selections and rejects unknown types", async () => {
  const f = await releaseFlowHttp();
  try {
    const web = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "Web 分类", owner: "负责人", business: "web" }, "root", 201);
    const tools = await f.json<DeliveryProject>("/api/v1/management/projects", "POST", { name: "效能分类", owner: "负责人", business: "productivity" }, "root", 201);
    const create = (projectId: string, extra: object = {}, status = 201) => f.json<ReleaseCandidate>("/api/v1/management/tasks", "POST", { projectId, title: "分类验收", ...extra }, "root", status);
    const appTask = await create(f.project.id), webTask = await create(web.id), toolTask = await create(tools.id);
    assert.equal(appTask.taskType, "需求测试");
    assert.equal(webTask.taskType, "需求测试");
    assert.equal(toolTask.taskType, "测试工具建设");
    assert.equal(appTask.currentProgress, "to-submit");
    assert.equal(toolTask.currentProgress, "development-ready");
    for (const taskType of TASK_TYPES) {
      const saved = await create(tools.id, { taskType });
      assert.equal(saved.taskType, taskType, "explicit types remain valid across businesses");
      assert.equal(saved.currentProgress, "development-ready", "type does not change the workflow");
    }
    for (const taskType of ["不存在", 123, null]) await create(tools.id, { taskType }, 400);
    const count = (await f.repository.listCandidates()).length;
    await assert.rejects(new ReleaseTestingService(f.repository).createCandidate({ projectId: tools.id, title: "非法类型", taskType: "不存在" as TaskType }), /任务类型无效/);
    assert.equal((await f.repository.listCandidates()).length, count);
    await f.update(toolTask.id, { taskType: "不存在" }, "root", 400);
    assert.deepEqual(await f.repository.findCandidate(toolTask.id), toolTask);

    const board = await f.json<WorkflowBoard>("/api/v1/management/board");
    let draft = selectTaskProject(board, initialTaskDraft(board), tools.id);
    assert.equal(draft.taskType, "测试工具建设");
    draft = selectTaskProject(board, draft, web.id);
    assert.equal(draft.taskType, "需求测试");
    draft = selectTaskType(draft, "需求测试");
    draft = selectTaskProject(board, draft, tools.id);
    assert.equal(draft.taskType, "需求测试", "even an explicit choice of the current default must be preserved");
    assert.equal(taskFormData(board, draft).get("taskType"), "需求测试");
    const beforeProject = selectTaskType(initialTaskDraft(board), "技术预研");
    assert.equal(selectTaskProject(board, beforeProject, tools.id).taskType, "技术预研");
    const changed = { ...board, projects: board.projects.map(project => project.id === tools.id ? { ...project, business: "web" as const } : project) };
    assert.equal(reconcileTaskDraft(changed, selectTaskProject(board, initialTaskDraft(board), tools.id)).draft.taskType, "需求测试");
    assert.equal(reconcileTaskDraft(changed, selectTaskType(draft, "AI 测试建设")).draft.taskType, "AI 测试建设");
    assert.equal((await f.read(toolTask.id)).taskType, "测试工具建设", "form changes never rewrite existing tasks");
  } finally { await f.close(); }
});

it("keeps task types in notification content and frozen combined reports without replacing them with group names", async () => {
  const f = await releaseFlowHttp();
  try {
    const service = new ReleaseTestingService(f.repository);
    const a = await f.create(["home-android"], "兼容验证"), b = await f.create(["home-android"], "回归验证");
    await f.update(a.id, { taskType: "系统兼容" });
    await f.update(b.id, { taskType: "版本回归" });
    for (const task of [a, b]) await prepareTaskStage(service, task.id, { progress: "release-flow" });
    const content = await assignmentContent(await f.read(a.id), f.repository, undefined);
    assert.equal(content?.taskType, "系统兼容");
    const report = await f.json<TestReport>("/api/v1/test-reports", "POST", {
      candidateId: a.id, targetIds: ["home-android"], scopes: [a, b].map(task => ({ candidateId: task.id, targetIds: ["home-android"] })),
    }, "root", 201);
    assert.equal(report.model.document.testType, "系统兼容、版本回归");
    assert.deepEqual(report.model.requirements?.map(task => task.testType), ["系统兼容", "版本回归"]);
    await f.update(a.id, { taskType: "技术预研" });
    const frozen = await f.json<TestReport>(`/api/v1/test-reports/${report.id}`);
    assert.equal(frozen.model.document.testType, report.model.document.testType);
    assert.deepEqual(frozen.model.requirements, report.model.requirements);
  } finally { await f.close(); }
});
