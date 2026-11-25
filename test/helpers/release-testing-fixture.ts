import type { InMemoryReleaseTestingRepository } from "../../src/release-testing/repository.js";
import type { SoftwareTarget } from "../../src/release-testing/types.js";
import { supportsProgressStatus, WORKFLOW_STAGES, type ReleaseCandidate, type WorkflowProgress } from "../../src/release-testing/types.js";
import type { ReleaseTestingService } from "../../src/release-testing/service.js";
import { workflowAdvanceState } from "../../src/release-testing/workflow.js";

export const RELEASE_TEST_TARGETS: SoftwareTarget[] = [
  { id: "app-neewer-home-android", name: "Neewer Home", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-home-ios", name: "Neewer Home", kind: "app", platform: "ios", enabled: true },
  { id: "app-neewer-studio-android", name: "Neewer Studio", kind: "app", platform: "android", enabled: true },
  { id: "app-neewer-studio-ios", name: "Neewer Studio", kind: "app", platform: "ios", enabled: true },
  { id: "app-ncc-android", name: "NCC", kind: "app", platform: "android", enabled: true },
];

export async function seedReleaseTargets(repository: InMemoryReleaseTestingRepository): Promise<void> {
  await repository.saveTargets(RELEASE_TEST_TARGETS);
}

export async function readTask(service: ReleaseTestingService, id: string): Promise<ReleaseCandidate> {
  const task = (await service.board()).candidates.find(value => value.id === id);
  if (!task) throw new Error(`Missing fixture task ${id}`);
  return task;
}

export async function advanceTask(service: ReleaseTestingService, id: string, input: { note?: string } = {}): Promise<ReleaseCandidate> {
  const task = await readTask(service, id);
  return service.advanceCandidate(id, { ...input, expectedUpdatedAt: task.updatedAt });
}

/** Fixture convenience only: the application has no bulk status update operation. */
export async function updatePlatformStatuses(service: ReleaseTestingService, id: string, input: Parameters<ReleaseTestingService["updateCandidate"]>[1]): Promise<ReleaseCandidate> {
  const task = await readTask(service, id);
  if (!task.linkedTargets.length) throw new Error("Fixture needs explicit platforms");
  for (const targetId of task.linkedTargets) await service.updateCandidate(id, { ...input, targetId });
  return readTask(service, id);
}

/** Reach a test setup stage through the same completion gates as the application. */
export async function prepareTaskStage(service: ReleaseTestingService, id: string, input: Parameters<ReleaseTestingService["updateCandidate"]>[1] & { progress: WorkflowProgress }): Promise<ReleaseCandidate> {
  const { progress, progressStatus, progressPercent, blockers, ...content } = input;
  if (Object.keys(content).length) await service.updateCandidate(id, content);
  let task = await readTask(service, id);
  for (let step = 0; task.currentProgress !== progress && step < WORKFLOW_STAGES.length; step++) {
    const advancing = workflowAdvanceState(task);
    if (supportsProgressStatus(advancing.progress)) {
      for (const { targetId } of advancing.current) await service.updateCandidate(id, { targetId, progressStatus: "completed", blockers: [] });
    }
    task = await advanceTask(service, id);
  }
  if (task.currentProgress !== progress) throw new Error(`Fixture cannot reach ${progress}`);
  if (progressStatus !== undefined || progressPercent !== undefined || blockers !== undefined) {
    for (const targetId of task.linkedTargets.filter(targetId => task.targetProgress?.[targetId]?.currentProgress === progress)) {
      await service.updateCandidate(id, { targetId, progressStatus, progressPercent, blockers });
    }
    return readTask(service, id);
  }
  return task;
}

/** Seed a persisted starting state for tests that deliberately load mixed or damaged data. */
export async function seedTaskStage(repository: InMemoryReleaseTestingRepository, id: string, stage: WorkflowProgress): Promise<ReleaseCandidate> {
  const task = await repository.findCandidate(id);
  if (!task) throw new Error(`Missing fixture task ${id}`);
  for (const progress of [task, ...Object.values(task.targetProgress ?? {})]) {
    progress.currentProgress = stage;
    progress.releaseState = stage === "release-flow" ? "pending-signature" : undefined;
    progress.progressStatus = "in-progress";
    progress.progressPercent = 0;
    progress.blockers = [];
    for (const [index, item] of WORKFLOW_STAGES.entries()) {
      progress.checkpoints[item.id].status = index < WORKFLOW_STAGES.findIndex(value => value.id === stage) ? "passed" : item.id === stage ? "in-progress" : "pending";
      delete progress.checkpoints[item.id].decidedAt;
    }
  }
  await repository.saveCandidate(task);
  return task;
}
