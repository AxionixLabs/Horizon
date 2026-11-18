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
    assert.equal(advanced.currentStage, "test-design");
    assert.equal(advanced.stages["requirements-review"].status, "passed");
    const blocked = await service.advanceCandidate(task.id, { status: "blocked", note: "缺少平板测试机" });
    assert.equal(blocked.status, "blocked");
    assert.deepEqual(blocked.blockers, ["缺少平板测试机"]);
    assert.equal((await service.board()).evidence.length, 1);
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
      currentStage: "compatibility", status: "awaiting-review", linkedApps: ["Neewer Studio", "NCC"], blockers: ["等待设备"],
    });
    assert.equal(updated.currentStage, "compatibility");
    assert.equal(updated.status, "awaiting-review");
    assert.deepEqual(updated.linkedApps, ["Neewer Studio", "NCC"]);
    assert.deepEqual(updated.blockers, ["等待设备"]);
    assert.equal(updated.stages.compatibility.status, "in-progress");
  });
});
