import { randomUUID } from "node:crypto";
import { platformLabel, type TargetPlatformId } from "./catalog.js";
import { taskWorkflow, type WorkflowProfile } from "./workflow-profiles.js";
import type { TaskActor } from "./task-permissions.js";
import { taskParticipation } from "./task-participation.js";
import type { EvidenceRecord, PlatformProgress, ReleaseCandidate, ReleaseTestingRepository, WorkflowProgress, WorkflowProgressStatus } from "./types.js";

export interface ActivityProgress {
  stage: WorkflowProgress;
  stageLabel: string;
  status: WorkflowProgressStatus;
  percent: number;
  blockers: string[];
}
export interface WorkAttribution { personnelId: string; userId: string; participation: "owner" | "support"; }
interface ActivityBase { actor: { id?: string; name: string }; workAttribution?: WorkAttribution | null; }
export type TaskActivity = ActivityBase & (
  | { type: "title"; before: string; after: string }
  | { type: "priority"; before: string; after: string }
  | { type: "taskType"; before: string; after: string }
  | { type: "owner"; before: { id?: string; name: string }; after: { id?: string; name: string } }
  | { type: "progress" | "advance"; platform: TargetPlatformId; platformLabel: string; before: ActivityProgress; after: ActivityProgress; note?: string }
);

function snapshot(progress: PlatformProgress, profile: WorkflowProfile): ActivityProgress {
  const releaseLabels = { "report-preparation": "报告准备", "pending-signature": "待签发", "pending-release": "待发布", launched: "已上线" };
  return { stage: progress.currentProgress,
    stageLabel: progress.currentProgress === "release-flow" && progress.releaseState ? releaseLabels[progress.releaseState] : profile.stages.find(stage => stage.id === progress.currentProgress)!.label,
    status: progress.progressStatus, percent: progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0), blockers: [...progress.blockers] };
}

/** Called inside the task transaction; records are immutable snapshots, independent of notification delivery. */
export async function recordTaskActivity(repository: ReleaseTestingRepository, before: ReleaseCandidate | undefined, after: ReleaseCandidate,
  actor?: TaskActor, targetId?: string, action: "progress" | "advance" = "progress", note?: string): Promise<void> {
  const identity = { id: actor?.id, name: actor?.displayName?.trim() || actor?.username?.trim() || actor?.id || "系统" };
  const entries: EvidenceRecord[] = [];
  if (before) for (const field of ["title", "priority", "taskType"] as const) {
    if (before[field] !== after[field]) entries.push({ id: randomUUID(), candidateId: after.id, kind: "task-change",
      title: ({ title: "修改任务名称", priority: "调整优先级", taskType: "调整任务类型" })[field], stage: after.currentProgress, createdAt: after.updatedAt,
      activity: { type: field, actor: identity, before: before[field], after: after[field] } });
  }
  const oldOwner = { id: before?.assignees?.ownerId || undefined, name: before?.owner || "" };
  const newOwner = { id: after.assignees?.ownerId || undefined, name: after.owner || "" };
  // IDs distinguish same-name people; a directory rename alone is not a reassignment.
  if ((oldOwner.id || newOwner.id) ? oldOwner.id !== newOwner.id : oldOwner.name !== newOwner.name) {
    entries.push({ id: randomUUID(), candidateId: after.id, kind: "task-change", title: !newOwner.name ? "清空主责" : !oldOwner.name ? "分配主责" : "更换主责",
      stage: after.currentProgress, createdAt: after.updatedAt, activity: { type: "owner", actor: identity, before: oldOwner, after: newOwner } });
  }
  const previous = targetId ? before?.targetProgress?.[targetId] : undefined, current = targetId ? after.targetProgress?.[targetId] : undefined;
  if (previous && current) {
    const profile = taskWorkflow(after, await repository.listProjects());
    const from = snapshot(previous, profile), to = snapshot(current, profile);
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      const target = (await repository.listTargets()).find(target => target.id === targetId)!;
      const matches = actor?.personnelUserId
        ? (await repository.listPersonnel()).filter(person => person.enabled && person.userId === actor.personnelUserId) : [];
      const person = matches.length === 1 ? matches[0] : undefined;
      const participation = person ? taskParticipation(after.assignees, person.id) : undefined;
      const workAttribution: WorkAttribution | null = person && participation
        ? { personnelId: person.id, userId: person.userId, participation } : null;
      const progressName = current.currentProgress === "development-running" ? "开发进度" : current.currentProgress === "self-testing" ? "自测进度" : "测试进度";
      const title = action === "advance" ? "推进阶段" : from.status !== "paused" && to.status === "paused" ? "暂停任务"
        : from.status === "paused" && to.status !== "paused" ? "结束暂停" : to.status === "paused" && JSON.stringify(from.blockers) !== JSON.stringify(to.blockers) ? "更新暂停原因" : `${progressName}更新`;
      entries.push({ id: randomUUID(), candidateId: after.id, targetId, kind: "task-change", title, stage: current.currentProgress, createdAt: after.updatedAt,
        activity: { type: action, actor: identity, workAttribution, platform: target.platform, platformLabel: platformLabel(target.platform), before: from, after: to, ...(note?.trim() ? { note: note.trim() } : {}) } });
    }
  }
  for (const entry of entries) await repository.appendEvidence(entry);
}
