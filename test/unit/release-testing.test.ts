import { advanceTask, prepareTaskStage, updatePlatformStatuses } from "../helpers/release-testing-fixture.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";
import { supportsProgressStatus, WORKFLOW_STAGES } from "../../src/release-testing/types.js";
import { ReleaseTestingService } from "../../src/release-testing/service.js";
import { seedReleaseTargets } from "../helpers/release-testing-fixture.js";

describe("test management platform", () => {
  async function markCurrentStageComplete(service: ReleaseTestingService, taskId: string) {
    const task = (await service.board()).candidates.find(value => value.id === taskId)!;
    if (task.linkedTargets.length) {
      for (const targetId of task.linkedTargets) {
        if (supportsProgressStatus(task.targetProgress?.[targetId]?.currentProgress ?? task.currentProgress)) await service.updateCandidate(taskId, { targetId, progressStatus: "completed" });
      }
    } else if (supportsProgressStatus(task.currentProgress)) await updatePlatformStatuses(service, taskId, { progressStatus: "completed" });
  }

  it("provides a read-only terminal compatibility catalog", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const initial = await service.listCompatibilityMatrix();
    assert.deepEqual(initial.map(system => system.id), ["ios", "ipados", "android", "android-tablet", "harmonyos", "macos", "windows", "browser"]);
    assert.deepEqual(initial.find(system => system.id === "ios")?.versions.map(version => version.label), ["15", "16", "17", "18", "26", "27"]);
    assert.deepEqual(initial.filter(system => system.category === "desktop").map(system => system.id), ["macos", "windows"]);
    assert.equal(initial.find(system => system.id === "browser")?.category, "browser");
    assert.deepEqual(initial.find(system => system.id === "android")?.targetPlatforms, ["android"]);
    assert.deepEqual(initial.filter(system => system.targetPlatforms.includes("android-tablet")).map(system => system.id), ["android-tablet"]);
    assert.equal(initial.some(system => ["server", "ai", "python", "node"].includes(system.id)), false);
    assert.equal((await service.board()).compatibilityMatrix?.find(system => system.id === "ios")?.versions.find(version => version.label === "17")?.enabled, true);
  });

  it("persists selected compatibility versions per testing platform", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const project = await service.createProject({ name: "兼容矩阵任务", owner: "owner" });
    const task = await service.createCandidate({ projectId: project.id, title: "按平台配置版本", owner: "tester" });
    const updated = await service.updateCandidate(task.id, {
      testing: {
        "ios-target": { compatibilityVersionIds: ["ios-17", "ios-17"] },
        "android-target": { compatibilityVersionIds: ["android-16"] },
      },
    });
    assert.deepEqual(updated.testing?.["ios-target"]?.compatibilityVersionIds, ["ios-17"]);
    assert.deepEqual(updated.testing?.["android-target"]?.compatibilityVersionIds, ["android-16"]);
    assert.equal(updated.currentProgress, "to-submit");
  });

  it("defaults new platform plans to enabled matching versions and preserves saved choices", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await service.saveTargets([
      { id: "home-ios", name: "Home", kind: "app", platform: "ios", enabled: true },
      { id: "home-android", name: "Home", kind: "app", platform: "android", enabled: true },
      { id: "home-tablet", name: "Home", kind: "app", platform: "android-tablet", enabled: true },
      { id: "home-windows", name: "Home", kind: "pc", platform: "windows", enabled: true },
      { id: "home-server", name: "Home", kind: "server", platform: "server", enabled: true },
    ]);
    await service.setCompatibilityEnabled("ios", "ios-17", false);
    await service.setCompatibilityEnabled("windows", undefined, false);
    const project = (await service.board()).projects.find(value => value.name === "Home")!;
    const task = await service.createCandidate({ projectId: project.id, title: "全选兼容范围", owner: "主责", linkedTargets: ["home-ios", "home-windows", "home-server"] });
    assert.deepEqual(task.testing?.["home-ios"]?.compatibilityVersionIds, ["ios-15", "ios-16", "ios-18", "ios-26", "ios-27"]);
    assert.deepEqual(task.testing?.["home-windows"]?.compatibilityVersionIds, []);
    assert.deepEqual(task.testing?.["home-server"]?.compatibilityVersionIds, []);
    assert.equal(task.testing?.["home-android"], undefined);
    const saved = await service.updateCandidate(task.id, { testing: { ...task.testing, "home-ios": { content: "有意清空", compatibilityVersionIds: [] } }, linkedTargets: project.targets });
    assert.deepEqual(saved.testing?.["home-ios"]?.compatibilityVersionIds, []);
    assert.deepEqual(saved.testing?.["home-android"]?.compatibilityVersionIds, ["android-10", "android-11", "android-12", "android-13", "android-14", "android-15", "android-16", "android-17"]);
    assert.deepEqual(saved.testing?.["home-tablet"]?.compatibilityVersionIds, ["android-tablet-10", "android-tablet-11", "android-tablet-12", "android-tablet-13", "android-tablet-14", "android-tablet-15", "android-tablet-16", "android-tablet-17"]);
    await service.setCompatibilityEnabled("ios", "ios-17", true);
    const reopened = (await service.board()).candidates.find(value => value.id === task.id)!;
    assert.deepEqual(reopened.testing?.["home-ios"]?.compatibilityVersionIds, []);
    const changed = await service.updateCandidate(task.id, { testing: { ...reopened.testing, "home-android": { compatibilityVersionIds: ["android-16"] } } });
    assert.deepEqual(changed.testing?.["home-android"]?.compatibilityVersionIds, ["android-16"]);
    assert.deepEqual(changed.testing?.["home-ios"], { content: "有意清空", compatibilityVersionIds: [] });
  });

  it("uses project platforms only when omitted and preserves an explicitly empty selection", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await service.saveTargets([
      { id: "home-ios", name: "Home", kind: "app", platform: "ios", enabled: true },
      { id: "home-android", name: "Home", kind: "app", platform: "android", enabled: true },
      { id: "studio-ios", name: "Studio", kind: "app", platform: "ios", enabled: true },
    ]);
    const project = (await service.board()).projects.find(value => value.name === "Home")!;
    const input = { projectId: project.id, title: "适配范围", owner: "主责" };
    assert.deepEqual((await service.createCandidate(input)).linkedTargets, ["home-ios", "home-android"]);
    const empty = await service.createCandidate({ ...input, linkedTargets: [] });
    assert.deepEqual(empty.linkedTargets, []);
    assert.deepEqual(empty.targetProgress, {});
    assert.deepEqual((await service.createCandidate({ ...input, linkedTargets: ["home-ios"] })).linkedTargets, ["home-ios"]);
    await assert.rejects(() => service.createCandidate({ ...input, linkedTargets: ["studio-ios"] }), /必须属于当前项目集/);
    assert.equal((await service.board()).candidates.length, 3);
  });

  it("builds task projects from the configured target groups", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);

    const projects = (await service.board()).projects;
    assert.deepEqual(projects, []);
    assert.deepEqual(await repository.listTargets(), []);
    assert.deepEqual((await service.board()).projects, await repository.listProjects());

    const emptyRepository = new InMemoryReleaseTestingRepository();
    await emptyRepository.saveTargets([]);
    const emptyService = new ReleaseTestingService(emptyRepository);
    assert.deepEqual((await emptyService.board()).projects, []);
  });

  it("only adds personnel after a unique DingTalk user ID match", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository, {
      resolveDingTalkUserIds: async name => name === "张三" ? ["ding-zhang-san"] : name === "重名" ? ["ding-a", "ding-b"] : [],
    });

    await assert.rejects(() => service.createPersonnel({ name: "不存在", role: "tester" }), /未查询到/);
    await assert.rejects(() => service.createPersonnel({ name: "重名", role: "developer" }), /多个/);
    assert.deepEqual(await repository.listPersonnel(), []);

    const person = await service.createPersonnel({ name: "张三", role: "tester" });
    assert.equal(person.userId, "ding-zhang-san");
    assert.equal((await service.board()).personnel?.[0]?.name, "张三");
    await assert.rejects(() => service.createPersonnel({ name: "张三", role: "tester" }), /已存在/);
    await service.deletePersonnel(person.id);
    const [archived] = await repository.listPersonnel();
    assert.equal(archived?.id, person.id);
    assert.equal(archived?.enabled, false);
    assert.ok(archived?.archivedAt);
    await service.deletePersonnel(person.id);
    assert.deepEqual(await repository.listPersonnel(), [archived]);
  });

  it("returns labeled DingTalk candidates for an ambiguous name and accepts the selected identity", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository, {
      resolveDingTalkUsers: async name => name === "林泽" ? [
        { userId: "lin-z-a", name: "林泽", department: "质量中心", position: "测试工程师", jobNumber: "A001" },
        { userId: "lin-z-b", name: "林泽", department: "研发中心", position: "后端工程师", jobNumber: "B002" },
      ] : [],
    });

    await assert.rejects(() => service.createPersonnel({ name: "林泽", role: "tester" }), error => {
      assert.match((error as Error).message, /候选列表/);
      assert.deepEqual((error as { candidates?: unknown[] }).candidates, [
        { userId: "lin-z-a", name: "林泽", department: "质量中心", position: "测试工程师", jobNumber: "A001" },
        { userId: "lin-z-b", name: "林泽", department: "研发中心", position: "后端工程师", jobNumber: "B002" },
      ]);
      return true;
    });

    const selected = await service.createPersonnel({ name: "林泽", role: "tester", userId: "lin-z-b", department: "研发中心", position: "后端工程师", jobNumber: "B002" });
    assert.equal(selected.userId, "lin-z-b");
    assert.deepEqual({ department: selected.department, position: selected.position, jobNumber: selected.jobNumber }, { department: "研发中心", position: "后端工程师", jobNumber: "B002" });
  });

  it("updates synchronized projects when settings change", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    await service.board();
    const targets = await repository.listTargets();
    await service.saveTargets(targets);
    const homeTarget = targets.find(target => target.name === "Neewer Home");
    assert.ok(homeTarget);
    await service.saveTargets(targets.filter(target => target.id !== homeTarget.id));
    const home = (await repository.listProjects()).find(project => project.name === "Neewer Home");
    assert.ok(home);
    assert.equal(home.targets.includes(homeTarget.id), false);

    const customTarget = { id: "app-custom-android", name: "新项目", kind: "app" as const, platform: "android" as const, enabled: true };
    await service.saveTargets([...targets, customTarget]);
    const customProject = (await repository.listProjects()).find(project => project.name === "新项目");
    assert.equal(customProject?.owner, "未设置");
    assert.equal(customProject?.logoDataUrl, PROJECT_LOGO_CONFIG.generic);
  });

  it("persists catalog and generic logo resources across replacement and deletion", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const home = await service.createProject({ name: "Neewer Home", owner: "owner" });
    assert.equal(home.logoDataUrl, PROJECT_LOGO_CONFIG.generic);
    const uploaded = "data:image/png;base64,AA==";
    assert.equal((await service.updateProject(home.id, { logoDataUrl: uploaded })).logoDataUrl, uploaded);
    assert.equal((await service.updateProject(home.id, { logoDataUrl: null })).logoDataUrl, PROJECT_LOGO_CONFIG.generic);
    assert.equal((await repository.listProjects()).find(project => project.id === home.id)?.logoDataUrl, PROJECT_LOGO_CONFIG.generic);
  });

  it("renames projects without breaking existing task references and removes empty projects with their platforms", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    const project = await service.createProject({ name: "待改名项目", owner: "owner", targets: ["app-neewer-home-android"] });
    const task = await service.createCandidate({ projectId: project.id, title: "改名同步", owner: "tester" });

    const renamed = await service.renameProject(project.id, "新项目名称");
    assert.equal(renamed.name, "新项目名称");
    const board = await service.board();
    assert.equal(board.projects.find(item => item.id === project.id)?.name, "新项目名称");
    assert.equal(board.candidates.find(item => item.id === task.id)?.projectId, project.id);
    await service.saveTargets(await repository.listTargets());
    assert.equal((await service.board()).projects.find(item => item.id === project.id)?.name, "新项目名称");

    await assert.rejects(() => service.deleteProject(project.id), /项目下存在任务/);
    const emptyProject = await service.createProject({ name: "待删除项目", owner: "owner", targets: ["app-neewer-home-ios"] });
    await service.deleteProject(emptyProject.id);
    assert.equal((await repository.listProjects()).some(item => item.id === emptyProject.id), false);
    assert.equal((await repository.listTargets()).some(item => item.id === "app-neewer-home-ios"), false);
  });

  it("keeps project sets and tasks independent of hardware or software categories", async () => {
    const service = new ReleaseTestingService(new InMemoryReleaseTestingRepository());
    const home = await service.createProject({ name: "Neewer Home", owner: "owner-a" });
    const studio = await service.createProject({ name: "Neewer Studio", owner: "owner-b" });
    const task = await service.createCandidate({ projectId: home.id, title: "NF07 适配", owner: "tester", taskType: "版本回归" });
    await service.createCandidate({ projectId: studio.id, title: "Studio 回归", owner: "tester" });
    assert.equal("kind" in home, false);
    assert.equal("kind" in task, false);
    assert.equal(task.currentProgress, "to-submit");
    assert.equal(task.taskType, "版本回归");
    assert.equal((await service.board()).candidates.length, 2);
  });

  it("advances the single lifecycle progress without requiring submission evidence", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    const project = await service.createProject({ name: "CT90C-2", owner: "owner", targets: ["app-neewer-home-android"] });
    const task = await service.createCandidate({ projectId: project.id, title: "多客户端验证", owner: "tester" });
    await markCurrentStageComplete(service, task.id);
    const advanced = await advanceTask(service, task.id, {});
    assert.equal(advanced.currentProgress, "test-ready");
    assert.equal(advanced.checkpoints["to-submit"].status, "passed");
    const evidence = (await service.board()).evidence;
    assert(evidence.some(item => item.activity?.type === "advance"));
    assert.equal(evidence.filter(item => item.kind !== "task-change").length, 0);
  });

  it("walks every lifecycle progress into the signed release flow", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    const project = await service.createProject({ name: "Studio", owner: "owner", targets: ["app-neewer-studio-android"] });
    const task = await service.createCandidate({ projectId: project.id, title: "完整发布流程", owner: "tester" });
    const progresses: string[] = [task.currentProgress];
    for (let index = 0; index < 5; index += 1) { await markCurrentStageComplete(service, task.id); progresses.push((await advanceTask(service, task.id, {})).currentProgress); }
    assert.deepEqual(progresses, [
      "to-submit", "test-ready", "test-running", "pre-release-running", "install-running", "release-flow",
    ]);
    assert.equal((await repository.findCandidate(task.id))?.releaseState, "report-preparation");
    await assert.rejects(() => advanceTask(service, task.id, {}), /测试报告尚未完成/);
  });

  it("advances only the explicit platform and refuses direct stage patches", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
    const task = await service.createCandidate({ projectId: project.id, title: "手动切换", owner: "tester" });
    const [targetId, sibling] = task.linkedTargets;
    assert(targetId && sibling);
    for (const stage of [...WORKFLOW_STAGES].filter(stage => stage.selectable)) {
      await assert.rejects(service.updateCandidate(task.id, Object.assign({ targetId }, { progress: stage.id })), /平台详情/);
    }
    await advanceTask(service, task.id, { targetId });
    const unchanged = (await repository.findCandidate(task.id))!;
    assert.equal(unchanged.targetProgress?.[targetId]?.currentProgress, "test-ready");
    assert.equal(unchanged.targetProgress?.[sibling]?.currentProgress, "to-submit");
    assert.equal(WORKFLOW_STAGES.find(stage => stage.id === "release-flow")?.selectable, false);
  });

  it("synchronizes percentages and completion per platform and rejects contradictory or invalid updates atomically", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
    const task = await service.createCandidate({ projectId: project.id, title: "百分比", owner: "tester" });
    const [targetId, sibling] = task.linkedTargets;
    assert(targetId && sibling);
    await prepareTaskStage(service, task.id, { progress: "test-running" });
    const update = async (input: Parameters<typeof service.updateCandidate>[1]) => (await service.updateCandidate(task.id, { targetId, ...input })).targetProgress![targetId]!;
    assert.equal((await update({ progressPercent: 80 })).progressStatus, "in-progress");
    assert.equal((await update({ progressStatus: "completed" })).progressPercent, 100);
    const lowered = await update({ progressPercent: 70 });
    assert.equal(lowered.progressStatus, "in-progress");
    assert.equal(lowered.checkpoints["test-running"].status, "in-progress");
    assert.equal(lowered.checkpoints["test-running"].decidedAt, undefined);
    assert.equal((await update({ progressPercent: 100 })).progressStatus, "completed");
    const paused = await update({ progressStatus: "paused", blockers: ["插入需求"] });
    assert.equal(paused.progressPercent, 99);
    assert.equal((await update({ progressPercent: 80 })).progressStatus, "paused");
    const before = await repository.findCandidate(task.id);
    for (const progressPercent of [-1, 101, 2.5, NaN, Infinity]) await assert.rejects(update({ progressPercent }), /0 至 100/);
    for (const input of [{ progressPercent: 100, progressStatus: "blocked" }, { progressPercent: 80, progressStatus: "completed" }] as const) {
      await assert.rejects(update(input), /必须一致/);
    }
    assert.deepEqual(await repository.findCandidate(task.id), before);
    assert.equal(before!.targetProgress![sibling]!.progressPercent, 0);
    await service.updateCandidate(task.id, { targetId, progressStatus: "completed", blockers: [] });
    await advanceTask(service, task.id, { targetId });
    await service.updateCandidate(task.id, { targetId: sibling, progressStatus: "completed" });
    const advanced = await advanceTask(service, task.id, {});
    assert.equal(advanced.targetProgress![targetId]!.progressPercent, 0);
    assert.equal(advanced.targetProgress![targetId]!.progressStatus, "in-progress");
    assert.equal(advanced.targetProgress![sibling]!.currentProgress, "pre-release-running");
    assert.equal((await update({ progressPercent: 80 })).progressStatus, "in-progress");
  });

  it("sequential fixture advances preserve platform state projection", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Studio", owner: "owner", apps: ["Neewer Studio"] });
    const task = await service.createCandidate({ projectId: project.id, title: "平台整体上线", owner: "tester" });
    for (let index = 0; index < 5; index += 1) { await markCurrentStageComplete(service, task.id); await advanceTask(service, task.id, {}); }

    const launched = await repository.findCandidate(task.id);
    assert.ok(launched);
    assert.equal(launched.currentProgress, "release-flow");
    assert.equal(launched.releaseState, "report-preparation");
    assert.equal(launched.progressStatus, "in-progress");
    for (const targetId of launched.linkedTargets) {
      assert.equal(launched.targetProgress?.[targetId]?.currentProgress, "release-flow");
      assert.equal(launched.targetProgress?.[targetId]?.releaseState, "report-preparation");
      assert.equal(launched.targetProgress?.[targetId]?.progressStatus, "in-progress");
    }
  });

  it("allows a completed platform to enter release flow while its sibling is unfinished", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
    const task = await service.createCandidate({ projectId: project.id, title: "多端内测", owner: "tester" });
    await prepareTaskStage(service, task.id, { progress: "install-running", progressStatus: "blocked" });
    await assert.rejects(advanceTask(service, task.id, {}), /待修复/);
    await updatePlatformStatuses(service, task.id, { progressStatus: "in-progress" });
    await service.updateCandidate(task.id, { targetId: task.linkedTargets[0]!, progressStatus: "completed" });
    await advanceTask(service, task.id, { targetId: task.linkedTargets[0]! });
    await service.updateCandidate(task.id, { targetId: task.linkedTargets[1]!, progressStatus: "completed" });
    const first = await advanceTask(service, task.id, {});
    assert.equal(first.currentProgress, "release-flow");
    assert.equal(first.releaseState, "report-preparation");
    assert.equal(first.targetProgress?.[task.linkedTargets[0]!]?.currentProgress, "release-flow");
    assert.equal((await service.board()).metrics.readyToLaunch, 0);
    assert.equal((await service.board()).metrics.awaitingReview, 0);
  });

  it("advances only the earliest completed platforms while keeping launched platforms unchanged", async () => {
    for (const storedStage of ["release-flow"] as const) {
      const repository = new InMemoryReleaseTestingRepository();
      await seedReleaseTargets(repository);
      const service = new ReleaseTestingService(repository);
      const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
      const task = await service.createCandidate({ projectId: project.id, title: "混合阶段", owner: "tester" });
      const [android, ios] = task.linkedTargets as [string, string];
      const mixed = await prepareTaskStage(service, task.id, { progress: "test-running" });
      const online = mixed.targetProgress![ios]!;
      Reflect.set(online, "currentProgress", storedStage);
      online.releaseState = "launched";
      online.progressStatus = "completed";
      online.progressPercent = 100;
      for (const checkpoint of Object.values(online.checkpoints)) checkpoint.status = "passed";
      online.checkpoints["release-flow"].evidenceCount = 2;
      online.checkpoints["release-flow"].note = "上线记录";
      await repository.saveCandidate(mixed);
      const board = await service.board();
      assert.equal(board.candidates[0]!.currentProgress, "test-running");
      assert.equal(board.candidates[0]!.targetProgress![ios]!.currentProgress, "release-flow");
      assert.equal(board.candidates[0]!.targetProgress![ios]!.checkpoints["release-flow"].evidenceCount, 2);
      assert.equal(board.candidates[0]!.targetProgress![ios]!.checkpoints["release-flow"].note, "上线记录");
      assert.equal((await repository.findCandidate(task.id))!.targetProgress![ios]!.currentProgress, storedStage, "reading does not rewrite stored tasks");
      await assert.rejects(advanceTask(service, task.id, {}), /当前平台阶段尚未完成/);
      for (const next of ["pre-release-running", "install-running", "release-flow"] as const) {
        const completed = await service.updateCandidate(task.id, { targetId: android, progressStatus: "completed" });
        const launchedBefore = structuredClone(completed.targetProgress![ios]);
        const advanced = await advanceTask(service, task.id, {});
        assert.equal(advanced.currentProgress, next);
        assert.equal(advanced.targetProgress![android]!.currentProgress, next);
        assert.deepEqual(advanced.targetProgress![ios], launchedBefore);
      }
      const pending = (await service.board()).candidates[0]!;
      assert.equal(pending.releaseState, "report-preparation");
      assert.equal(pending.targetProgress![ios]!.releaseState, "launched");
      await assert.rejects(advanceTask(service, task.id, {}), /测试报告尚未完成/);
    }
  });

  it("keeps sibling blockers isolated and refuses missing platform data", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
    const task = await service.createCandidate({ projectId: project.id, title: "分阶段阻塞", owner: "tester" });
    const [android, ios] = task.linkedTargets as [string, string];
    await prepareTaskStage(service, task.id, { progress: "test-running" });
    const mixed = await service.updateCandidate(task.id, { targetId: android, progressStatus: "completed" });
    assert.equal(mixed.progressStatus, "in-progress");
    mixed.targetProgress![ios]!.currentProgress = "pre-release-running";
    mixed.targetProgress![ios]!.progressStatus = "blocked";
    mixed.targetProgress![ios]!.blockers = ["预发缺陷"];
    await repository.saveCandidate(mixed);
    assert.equal((await service.board()).candidates[0]!.progressStatus, "completed");
    const advanced = await advanceTask(service, task.id, {});
    assert.equal(advanced.currentProgress, "pre-release-running");
    assert.equal(advanced.progressStatus, "blocked");
    assert.deepEqual(advanced.targetProgress![ios], mixed.targetProgress![ios]);
    await assert.rejects(advanceTask(service, task.id, { targetId: ios }), /待修复/);
    assert.deepEqual(await repository.findCandidate(task.id), advanced);
    delete advanced.targetProgress![ios];
    await repository.saveCandidate(advanced);
    await assert.rejects(advanceTask(service, task.id, { targetId: ios }), /数据无效/);
  });

  it("keeps a blocked state attached to the current progress until it is resolved", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", targets: ["app-neewer-home-android"] });
    const task = await service.createCandidate({ projectId: project.id, title: "环境测试", owner: "tester" });
    await prepareTaskStage(service, task.id, { progress: "test-running", progressStatus: "blocked", blockers: ["缺少测试包"] });
    assert.equal((await service.board()).metrics.blockedCandidates, 1);
    await assert.rejects(() => advanceTask(service, task.id, {}), /待修复/);
    const resumed = await updatePlatformStatuses(service, task.id, { progressStatus: "completed", blockers: [] });
    assert.equal(resumed.currentProgress, "test-running");
    assert.equal(resumed.progressStatus, "completed");
    assert.equal((await advanceTask(service, task.id, {})).currentProgress, "pre-release-running");
  });

  it("requires a blocker description for paused tasks and prevents advancement", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", targets: ["app-neewer-home-android"] });
    const task = await service.createCandidate({ projectId: project.id, title: "插入需求", owner: "tester" });
    await prepareTaskStage(service, task.id, { progress: "test-running" });
    await assert.rejects(() => updatePlatformStatuses(service, task.id, { progressStatus: "paused" }), /暂停原因/);
    const paused = await updatePlatformStatuses(service, task.id, { progressStatus: "paused", blockers: ["插入需求待确认"] });
    assert.equal(paused.progressStatus, "paused");
    await assert.rejects(() => advanceTask(service, task.id, {}), /已暂停/);
    const resumed = await updatePlatformStatuses(service, task.id, { progressStatus: "completed", blockers: [] });
    assert.equal(resumed.progressStatus, "completed");
    assert.equal((await advanceTask(service, task.id, {})).currentProgress, "pre-release-running");
  });

  it("stores ownership, priority, dates and a downloadable submission sheet", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner" });
    const task = await service.createCandidate({
      projectId: project.id, title: "NF07 提测", owner: "徐烈", taskType: "线上问题", testSupports: ["杨阳", "杨阳", "蒋芊"], developers: ["研发甲", "研发乙"], priority: "P0",
      plannedSubmitDate: "2026-11-20", plannedCompletionDate: "2026-11-25", actualCompletionDate: "2026-11-24",
    });
    const attachedTask = await service.addAttachment(task.id, { fileName: "NF07-提测单.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 5, data: Buffer.from("brief") });
    assert.equal(task.priority, "P0");
    assert.equal(task.taskType, "线上问题");
    assert.deepEqual(task.testSupports, ["杨阳", "蒋芊"]);
    assert.deepEqual(task.developers, ["研发甲", "研发乙"]);
    assert.equal(task.plannedSubmitDate, "2026-11-20");
    assert.equal(task.actualCompletionDate, "2026-11-24");
    assert.equal((await service.board()).attachments[0]?.fileName, "NF07-提测单.docx");
    const attachmentId = attachedTask.submissionAttachmentId;
    assert.ok(attachmentId);
    assert.deepEqual((await service.readAttachment(attachmentId)).data, Buffer.from("brief"));
    assert.equal((await service.updateCandidate(task.id, { actualCompletionDate: "" })).actualCompletionDate, undefined);
  });

  it("updates progress, apps and blockers without advancing automatically", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Studio", owner: "owner", apps: ["Neewer Studio"] });
    const task = await service.createCandidate({ projectId: project.id, title: "兼容性", owner: "tester" });
    const updated = await prepareTaskStage(service, task.id, { progress: "pre-release-running", linkedTargets: ["app-neewer-studio-android", "app-neewer-studio-ios"], blockers: ["等待设备"] });
    assert.equal(updated.currentProgress, "pre-release-running");
    assert.deepEqual(updated.linkedApps, ["Neewer Studio"]);
    assert.deepEqual(updated.blockers, ["等待设备"]);
    assert.equal(updated.checkpoints["pre-release-running"].status, "in-progress");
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

  it("keeps the selected project order when project records are rebuilt from targets", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const initial = await service.board();
    const home = initial.projects.find(project => project.name === "Neewer Home");
    const studio = initial.projects.find(project => project.name === "Neewer Studio");
    assert.ok(home && studio);
    const ids = [studio.id, home.id, ...initial.projects.filter(project => project.id !== home.id && project.id !== studio.id).map(project => project.id)];
    await service.reorderProjects(ids);

    const rebuiltRepository = new InMemoryReleaseTestingRepository();
    await rebuiltRepository.saveTargets(await repository.listTargets());
    const rebuilt = await new ReleaseTestingService(rebuiltRepository).board();
    assert.deepEqual(rebuilt.projects.slice(0, 2).map(project => project.name), ["Neewer Studio", "Neewer Home"]);
  });

  it("supports explicit sequential platform advances", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Studio", owner: "owner", apps: ["Neewer Studio"] });
    const task = await service.createCandidate({ projectId: project.id, title: "平台分开推进", owner: "tester" });
    assert.ok(task.linkedTargets.length > 1);
    const [firstTarget, secondTarget] = task.linkedTargets;
    if (!firstTarget || !secondTarget) throw new Error("expected two linked targets");
    await markCurrentStageComplete(service, task.id);
    const advanced = await advanceTask(service, task.id, {});
    assert.equal(advanced.targetProgress?.[firstTarget]?.currentProgress, "test-ready");
    assert.equal(advanced.targetProgress?.[secondTarget]?.currentProgress, "test-ready");
    assert.equal(advanced.currentProgress, "test-ready");
    await assert.rejects(() => advanceTask(service, task.id, Object.assign({ note: "" }, { targetId: "unknown-target" })), /请指定任务内/);
  });

  it("updates one platform progress without changing the sibling or overall bottleneck", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    await seedReleaseTargets(repository);
    const service = new ReleaseTestingService(repository);
    const project = await service.createProject({ name: "Neewer Studio", owner: "owner", apps: ["Neewer Studio"] });
    const task = await service.createCandidate({ projectId: project.id, title: "平台状态隔离", owner: "tester" });
    const [firstTarget, secondTarget] = task.linkedTargets;
    assert.ok(firstTarget && secondTarget);
    await assert.rejects(() => service.updateCandidate(task.id, Object.assign({ targetId: firstTarget }, { progress: "test-running" })), /平台详情/);
    const updated = await prepareTaskStage(service, task.id, { progress: "test-running" });
    assert.equal(updated.targetProgress?.[firstTarget]?.currentProgress, "test-running");
    assert.equal(updated.targetProgress?.[firstTarget]?.progressStatus, "in-progress");
    assert.equal(updated.targetProgress?.[secondTarget]?.currentProgress, "test-running");
    assert.equal(updated.currentProgress, "test-running");
    assert.equal(updated.targetProgress?.[secondTarget]?.progressStatus, "in-progress");
  });

  it("keeps tasks in creation order when platform progress updates timestamps", async () => {
    const repository = new InMemoryReleaseTestingRepository();
    const service = new ReleaseTestingService(repository);
    await seedReleaseTargets(repository);
    const project = await service.createProject({ name: "Neewer Home", owner: "owner", apps: ["Neewer Home"] });
    const first = await service.createCandidate({ projectId: project.id, title: "先创建的任务", owner: "tester" });
    const second = await service.createCandidate({ projectId: project.id, title: "后创建的任务", owner: "tester" });
    await repository.saveCandidate({ ...first, sortOrder: undefined, createdAt: "2026-01-01T00:00:00.000Z" });
    await repository.saveCandidate({ ...second, sortOrder: undefined, createdAt: "2026-01-01T00:00:01.000Z" });
    assert.deepEqual((await service.board()).candidates.map(candidate => candidate.id), [first.id, second.id]);
    await markCurrentStageComplete(service, first.id);
    await advanceTask(service, first.id, {});
    assert.deepEqual((await service.board()).candidates.map(candidate => candidate.id), [first.id, second.id]);
  });
});

 it("scopes directory departures, preserves archived identity, and restores on return", async () => {
  const repository = new InMemoryReleaseTestingRepository();
  let members = [{ userId: "a", name: "甲", departmentPath: ["甲部"] }, { userId: "b", name: "乙", departmentPath: ["甲部"] }];
  let fail = false;
  const service = new ReleaseTestingService(repository, { syncDingTalkDirectory: async rootDepartment => { if (fail) throw Error("network"); return { rootDepartment, members }; } });
  await service.syncPersonnel("甲部");
  const before = await repository.listPersonnel();
  const b = before.find(person => person.userId === "b")!;
  await repository.savePersonnel([...before, { ...b, id: "other", userId: "other", departmentPath: ["乙部"], directoryRoot: "乙部" }]);
  members = members.slice(0,1);
  fail = true; await assert.rejects(service.syncPersonnel("甲部"));
  assert.equal((await repository.listPersonnel()).find(person => person.id === b.id)?.enabled, true);
  fail = false; assert.equal((await service.syncPersonnel("甲部")).disabled, 1);
  const departed = (await repository.listPersonnel()).find(person => person.id === b.id)!;
  assert.ok(departed.departedAt); assert.equal(departed.enabled, false);
  assert.equal((await repository.listPersonnel()).find(person => person.id === "other")?.enabled, true);
  await service.deletePersonnel(b.id); await service.syncPersonnel("甲部");
  assert.ok((await repository.listPersonnel()).find(person => person.id === b.id)?.archivedAt);
  members.push({ userId: "b", name: "乙", departmentPath: ["甲部"] });
  await service.syncPersonnel("甲部");
  const restored = (await repository.listPersonnel()).find(person => person.id === b.id)!;
  assert.equal(restored.enabled, true); assert.equal(restored.archivedAt, undefined); assert.equal(restored.departedAt, undefined);
});
