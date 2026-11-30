import { randomUUID } from "node:crypto";
import { orderedTargetIds, platformLabel } from "./catalog.js";
import type { ReleaseTestingConfig } from "./config.js";
import type { ReleaseCandidate, ReleaseTestingRepository } from "./types.js";
import type { AssignmentContent } from "./assignment-model.js";
import type { TaskActor } from "./task-permissions.js";

export async function recordAssignment(task: ReleaseCandidate, previous: Pick<ReleaseCandidate, "owner" | "assignees"> | undefined,
  repository: ReleaseTestingRepository, config: ReleaseTestingConfig["assignmentNotifications"], actor?: TaskActor): Promise<void> {
  const ownerId = task.assignees?.ownerId;
  if (ownerId === previous?.assignees?.ownerId) return;
  delete task.assignmentNotice;
  if (!ownerId) return;
  const content = await assignmentContent(task, repository, config?.publicUrl, actor);
  if (content) task.assignmentNotice = { id: randomUUID(), createdAt: task.updatedAt, state: "ready",
    content: { ...content, previousOwner: previous?.owner || undefined } };
}

export async function assignmentContent(task: ReleaseCandidate, repository: ReleaseTestingRepository,
  publicUrl: string | undefined, actor?: TaskActor): Promise<AssignmentContent | undefined> {
  const ownerId = task.assignees?.ownerId;
  const [people, projects, targets] = await Promise.all([repository.listPersonnel(), repository.listProjects(), repository.listTargets()]);
  const owner = people.find(person => person.id === ownerId && person.enabled);
  const project = projects.find(project => project.id === task.projectId);
  if (!ownerId || !owner || !project) return;
  const url = publicUrl ? new URL(publicUrl) : undefined;
  if (url) { url.searchParams.set("task", task.id); url.hash = "tasks"; }
  return { candidateId: task.id, business: project.business, project: project.name, title: task.title,
      taskType: task.taskType, priority: task.priority, platforms: [...new Set(orderedTargetIds(task.linkedTargets, targets).flatMap(id => {
        const target = targets.find(target => target.id === id); return target ? [platformLabel(target.platform)] : [];
      }))], pausedPlatforms: orderedTargetIds(task.linkedTargets, targets).flatMap(id => {
        const progress = task.targetProgress?.[id], target = targets.find(target => target.id === id);
        return target && progress?.progressStatus === "paused" ? [{ platform: platformLabel(target.platform), reasons: [...progress.blockers] }] : [];
      }), ownerId, ownerName: owner.name, userId: owner.userId, previousOwner: task.assignmentNotice?.content.previousOwner,
      sender: actor?.displayName || actor?.username || "管理员", actorId: actor?.id, taskUrl: url?.href ?? "" };
}
