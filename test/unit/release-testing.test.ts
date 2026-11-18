import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";

describe("test management platform", () => {
  it("keeps hardware and software projects as separate task dimensions", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const hardware = await service.createProject({ name: "FX100B", kind: "hardware", owner: "owner-a", devices: ["FX100B"] });
    const software = await service.createProject({ name: "Neewer Studio", kind: "software", owner: "owner-b", apps: ["Neewer Studio"] });
    const hardwareTask = await service.createCandidate({ projectId: hardware.id, title: "FX100B 适配", version: "fw-1.8", owner: "tester" });
    await service.createCandidate({ projectId: software.id, title: "Studio 回归", version: "4.2.0", owner: "tester" });

    assert.equal(hardwareTask.kind, "hardware");
    assert.deepEqual(hardwareTask.linkedDevices, ["FX100B"]);
    const board = await service.board();
    assert.equal(board.projects.length, 2);
    assert.equal(board.candidates.length, 2);
  });

  it("advances one stage, records evidence, and preserves a blocker", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "CT90C-2", kind: "hardware", owner: "owner" });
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
    const project = await service.createProject({ name: "Studio", kind: "software", owner: "owner" });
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
    const project = await service.createProject({ name: "Neewer Home", kind: "software", owner: "owner" });
    const task = await service.createCandidate({ projectId: project.id, title: "NF07 接入", owner: "tester" });

    assert.equal(task.version, "");
  });

  it("updates the current stage, status, apps and blockers without advancing automatically", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "Studio", kind: "software", owner: "owner", apps: ["Neewer Studio"] });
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
    const first = await service.createProject({ name: "First", kind: "software", owner: "owner" });
    const second = await service.createProject({ name: "Second", kind: "software", owner: "owner" });
    const third = await service.createProject({ name: "Third", kind: "software", owner: "owner" });
    assert.deepEqual((await service.reorderProjects([third.id, first.id, second.id])).map(project => project.id), [third.id, first.id, second.id]);
    await assert.rejects(() => service.reorderProjects([first.id, second.id]), /必须包含当前全部项目/);

    const firstTask = await service.createCandidate({ projectId: first.id, title: "First task", owner: "tester" });
    const secondTask = await service.createCandidate({ projectId: first.id, title: "Second task", owner: "tester" });
    assert.deepEqual((await service.reorderCandidates(first.id, [secondTask.id, firstTask.id])).map(task => task.id), [secondTask.id, firstTask.id]);
    await assert.rejects(() => service.reorderCandidates(first.id, [firstTask.id, firstTask.id]), /必须包含当前全部项目/);
  });

  it("advances one selected platform without moving its sibling platform", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "Neewer Studio", kind: "software", owner: "owner", apps: ["Neewer Studio"] });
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
});
