import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

describe("test management platform", () => {
  it("keeps project sets and tasks independent of legacy project type fields", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const deviceProject = await service.createProject({ name: "FX100B", owner: "owner-a", devices: ["FX100B"] });
    const appProject = await service.createProject({ name: "Neewer Studio", owner: "owner-b", apps: ["Neewer Studio"] });
    const deviceTask = await service.createCandidate({ projectId: deviceProject.id, title: "FX100B 适配", version: "fw-1.8", owner: "tester" });
    await service.createCandidate({ projectId: appProject.id, title: "Studio 回归", version: "4.2.0", owner: "tester" });

    assert.equal("kind" in deviceProject, false);
    assert.equal("kind" in deviceTask, false);
    assert.deepEqual(deviceTask.linkedDevices, ["FX100B"]);
    const board = await service.board();
    assert.equal(board.projects.length, 2);
    assert.equal(board.candidates.length, 2);
  });

  it("merges legacy project aliases into the canonical project set and removes the old row", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const setup = new ReleaseTestingService(repository);
    const canonical = await setup.createProject({ name: "Neewer Home", owner: "owner" });
    const task = await setup.createCandidate({ projectId: canonical.id, title: "BF07 历史任务", owner: "tester" });
    await repository.saveProject({
      id: "hardware-bf07", name: "BF07", owner: "legacy", apps: ["Neewer Home"], targets: task.linkedTargets,
      devices: ["BF07"], status: "active", createdAt: task.createdAt, updatedAt: task.updatedAt,
    });
    await repository.saveCandidate({ ...task, projectId: "hardware-bf07" });

    const service = new ReleaseTestingService(repository);
    const board = await service.board();
    assert.deepEqual(board.projects.map(project => project.name), ["Neewer Home"]);
    assert.equal(board.candidates[0]?.projectId, canonical.id);
    assert.equal((await repository.listProjects()).some(project => project.id === "hardware-bf07"), false);
  });

  it("advances one stage, records evidence, and preserves a blocker", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "CT90C-2", owner: "owner" });
    const task = await service.createCandidate({ projectId: project.id, title: "多客户端验证", version: "rc1", owner: "tester" });

    await service.addEvidence(task.id, { kind: "log", title: "需求评审记录" });
    const advanced = await service.advanceCandidate(task.id, {});
    assert.equal(advanced.currentStage, "test-environment");
    assert.equal(advanced.currentState, "ready-to-test");
    assert.equal(advanced.stages["test-environment"].status, "in-progress");
    const blocked = await service.advanceCandidate(task.id, { status: "blocked", note: "缺少平板测试机" });
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.currentState, "test-paused");
    assert.deepEqual(blocked.blockers, ["缺少平板测试机"]);
    const resumed = await service.advanceCandidate(task.id, { status: "on-track" });
    assert.equal(resumed.currentState, "ready-to-test");
    assert.equal((await service.board()).evidence.length, 1);
  });

  it("uses four phases and keeps pre-release states separate from test states", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "Studio", owner: "owner" });
    const task = await service.createCandidate({ projectId: project.id, title: "完整发布流程", owner: "tester" });
    const states: string[] = [];
    for (let index = 0; index < 12; index += 1) states.push((await service.advanceCandidate(task.id, {})).currentState);
    assert.deepEqual(states, [
      "ready-to-test", "testing", "test-completed", "test-fix-verification", "ready-for-pre-release",
      "pre-release-ready-to-test", "pre-release-testing", "pre-release-completed", "pre-release-fix-verification", "ready-for-install-verification",
      "overwrite-verification", "review",
    ]);
    const launched = await service.advanceCandidate(task.id, {});
    assert.equal(launched.currentState, "launched");
    assert.equal(launched.currentStage, "release-review");
  });

  it("allows a task without a firmware or version value", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "Neewer Home", owner: "owner" });
    const task = await service.createCandidate({ projectId: project.id, title: "NF07 接入", owner: "tester" });

    assert.equal(task.version, "");
  });

  it("stores task ownership, priority, dates and a downloadable submission sheet", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner" });
    const task = await service.createCandidate({
      projectId: project.id, title: "NF07 提测", owner: "徐烈", testSupports: ["杨阳", "杨阳", "蒋芊"], developers: ["研发甲", "研发乙"], priority: "P0",
      plannedSubmitDate: "2026-11-20", plannedCompletionDate: "2026-11-25", actualCompletionDate: "2026-11-24",
      attachment: { fileName: "NF07-提测单.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 5, data: Buffer.from("brief") },
    });

    assert.equal(task.priority, "P0");
    assert.deepEqual(task.testSupports, ["杨阳", "蒋芊"]);
    assert.deepEqual(task.developers, ["研发甲", "研发乙"]);
    assert.equal(task.plannedSubmitDate, "2026-11-20");
    assert.equal(task.actualCompletionDate, "2026-11-24");
    assert.equal((await service.board()).attachments[0]?.fileName, "NF07-提测单.docx");
    const attachmentId = task.submissionAttachmentId;
    assert.ok(attachmentId);
    assert.deepEqual((await service.readAttachment(attachmentId)).data, Buffer.from("brief"));
    const cleared = await service.updateCandidate(task.id, { actualCompletionDate: "" });
    assert.equal(cleared.actualCompletionDate, undefined);
  });

  it("updates the current stage, status, apps and blockers without advancing automatically", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "Studio", owner: "owner", apps: ["Neewer Studio"] });
    const task = await service.createCandidate({ projectId: project.id, title: "兼容性", version: "4.2.0", owner: "tester" });
    const updated = await service.updateCandidate(task.id, {
      currentState: "pre-release-testing", status: "awaiting-review", linkedApps: ["Neewer Studio", "NCC"], blockers: ["等待设备"],
    });
    assert.equal(updated.currentStage, "pre-release");
    assert.equal(updated.currentState, "pre-release-testing");
    assert.equal(updated.status, "awaiting-review");
    assert.deepEqual(updated.linkedApps, ["Neewer Studio", "NCC"]);
    assert.deepEqual(updated.blockers, ["等待设备"]);
    assert.equal(updated.stages["pre-release"].status, "in-progress");
  });

  it("persists project and task order while rejecting incomplete reorder payloads", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const first = await service.createProject({ name: "First", owner: "owner" });
    const second = await service.createProject({ name: "Second", owner: "owner" });
    const third = await service.createProject({ name: "Third", owner: "owner" });
    assert.deepEqual((await service.reorderProjects([third.id, first.id, second.id])).map(project => project.id), [third.id, first.id, second.id]);
    await assert.rejects(() => service.reorderProjects([first.id, second.id]), /必须包含当前全部项目集/);

    const firstTask = await service.createCandidate({ projectId: first.id, title: "First task", owner: "tester" });
    const secondTask = await service.createCandidate({ projectId: first.id, title: "Second task", owner: "tester" });
    assert.deepEqual((await service.reorderCandidates(first.id, [secondTask.id, firstTask.id])).map(task => task.id), [secondTask.id, firstTask.id]);
    await assert.rejects(() => service.reorderCandidates(first.id, [firstTask.id, firstTask.id]), /必须包含当前全部任务/);
  });

  it("advances one selected platform without moving its sibling platform", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "Neewer Studio", owner: "owner", apps: ["Neewer Studio"] });
    const task = await service.createCandidate({ projectId: project.id, title: "平台分开推进", owner: "tester" });
    assert.ok(task.linkedTargets.length > 1);
    const [firstTarget, secondTarget] = task.linkedTargets;
    if (!firstTarget || !secondTarget) throw new Error("expected two linked targets");

    const advanced = await service.advanceCandidate(task.id, { targetId: firstTarget });
    const targetProgress = advanced.targetProgress;
    if (!targetProgress) throw new Error("expected platform progress");
    const firstProgress = targetProgress[firstTarget];
    const secondProgress = targetProgress[secondTarget];
    if (!firstProgress || !secondProgress) throw new Error("expected progress for both platforms");
    assert.equal(firstProgress.currentState, "ready-to-test");
    assert.equal(secondProgress.currentState, "to-submit");
    assert.equal(advanced.currentState, "ready-to-test");
    assert.equal(advanced.status, "on-track");
    await assert.rejects(() => service.advanceCandidate(task.id, { targetId: "unknown-target" }), /不属于当前测试任务/);
  });

  it("keeps legacy tasks in creation order when platform progress updates timestamps", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
    const first = await service.createCandidate({ projectId: project.id, title: "先创建的任务", owner: "tester" });
    const second = await service.createCandidate({ projectId: project.id, title: "后创建的任务", owner: "tester" });
    await repository.saveCandidate({ ...first, sortOrder: undefined, createdAt: "2026-01-01T00:00:00.000Z" });
    await repository.saveCandidate({ ...second, sortOrder: undefined, createdAt: "2026-01-01T00:00:01.000Z" });

    assert.deepEqual((await service.board()).candidates.map(candidate => candidate.id), [first.id, second.id]);
    await service.advanceCandidate(first.id, { targetId: first.linkedTargets[0] });
    assert.deepEqual((await service.board()).candidates.map(candidate => candidate.id), [first.id, second.id]);
  });

  it("merges duplicate canonical project sets and keeps every task sortable once", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const setup = new ReleaseTestingService(repository);
    const first = await setup.createProject({ name: "Neewer Home", owner: "owner-a" });
    const firstTask = await setup.createCandidate({ projectId: first.id, title: "Home Android", owner: "tester" });
    await repository.saveProject({
      id: "project-home-duplicate", name: "Neewer Home", owner: "owner-b", apps: ["Neewer Home"], targets: first.targets,
      devices: ["NF07"], status: "active", sortOrder: 1, createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const second = await setup.createCandidate({ projectId: "project-home-duplicate", title: "Home iOS", owner: "tester" });
    const service = new ReleaseTestingService(repository);
    const board = await service.board();
    assert.equal(board.projects.filter(project => project.name === "Neewer Home").length, 1);
    assert.deepEqual(board.candidates.map(candidate => candidate.title), [firstTask.title, second.title]);
    const canonicalId = board.projects[0]?.id;
    assert.ok(canonicalId);
    assert.ok(board.candidates.every(candidate => candidate.projectId === canonicalId));
    assert.deepEqual((await service.reorderCandidates(canonicalId, board.candidates.map(candidate => candidate.id))).map(candidate => candidate.id), board.candidates.map(candidate => candidate.id));
    assert.equal((await repository.listProjects()).length, 1);
  });

  it("renames legacy hardware and software project ids to neutral ids", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await repository.saveProject({
      id: "software-neewer-home", name: "Neewer Home", owner: "legacy", apps: ["Neewer Home"], targets: ["app-neewer-home-android"],
      devices: [], status: "active", sortOrder: 0, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const setup = new ReleaseTestingService(repository);
    await setup.board();
    const legacyProject = (await repository.listProjects())[0];
    if (!legacyProject) throw new Error("expected migrated project");
    const task = await setup.createCandidate({ projectId: legacyProject.id, title: "历史任务", owner: "tester" });
    await repository.saveProject({ ...legacyProject, id: "software-neewer-home", name: "Neewer Home" });
    await repository.saveCandidate({ ...task, projectId: "software-neewer-home" });
    const service = new ReleaseTestingService(repository);
    const board = await service.board();
    assert.equal(board.projects[0]?.id, "project-neewer-home");
    assert.equal(board.candidates[0]?.projectId, "project-neewer-home");
    assert.equal((await repository.listProjects()).some(project => project.id === "software-neewer-home"), false);
    assert.equal((await repository.findCandidate(task.id))?.projectId, "project-neewer-home");
  });
});
