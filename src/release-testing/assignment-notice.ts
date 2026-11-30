import { randomUUID } from "node:crypto";
import { orderedTargetIds, platformLabel } from "./catalog.js";
import type { ReleaseTestingConfig } from "./config.js";
import type { ReleaseCandidate, ReleaseTestingRepository } from "./types.js";
import type { TaskActor } from "./task-permissions.js";

export async function recordAssignment(task: ReleaseCandidate, previous: Pick<ReleaseCandidate, "owner" | "assignees"> | undefined,
  repository: ReleaseTestingRepository, config: ReleaseTestingConfig["assignmentNotifications"], notify: boolean | undefined, actor?: TaskActor): Promise<void> {
  const ownerId = task.assignees?.ownerId;
  if (ownerId === previous?.assignees?.ownerId) return;
  delete task.assignmentNotice;
  if (!ownerId || !actor) return;
  const [people, projects, targets] = await Promise.all([repository.listPersonnel(), repository.listProjects(), repository.listTargets()]);
  const owner = people.find(person => person.id === ownerId && person.enabled);
  const project = projects.find(project => project.id === task.projectId);
  if (!owner || !project) return;
  const url = config?.publicUrl ? new URL(config.publicUrl) : undefined;
  if (url) { url.searchParams.set("task", task.id); url.hash = "tasks"; }
  task.assignmentNotice = { id: randomUUID(), createdAt: task.updatedAt,
    state: notify === false ? "muted" : config?.enabled && url ? "pending" : "disabled",
    content: { candidateId: task.id, business: project.business, project: project.name, title: task.title,
      taskType: task.taskType, priority: task.priority, platforms: [...new Set(orderedTargetIds(task.linkedTargets, targets).flatMap(id => {
        const target = targets.find(target => target.id === id); return target ? [platformLabel(target.platform)] : [];
      }))], pausedPlatforms: orderedTargetIds(task.linkedTargets, targets).flatMap(id => {
        const progress = task.targetProgress?.[id], target = targets.find(target => target.id === id);
        return target && progress?.progressStatus === "paused" ? [{ platform: platformLabel(target.platform), reasons: [...progress.blockers] }] : [];
      }), ownerId, ownerName: owner.name, userId: owner.userId, previousOwner: previous?.owner || undefined,
      sender: actor.displayName || actor.username || "管理员", actorId: actor.id, taskUrl: url?.href ?? "" } };
}
