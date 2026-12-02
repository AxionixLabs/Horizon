import type { TaskAssignees } from "./types.js";
import type { TaskActivity } from "./task-activity.js";

/** Notification recipients and administrative access do not establish personal work ownership. */
export function taskParticipation(assignees: TaskAssignees | undefined, personnelId: string): "owner" | "support" | undefined {
  if (!personnelId) return undefined;
  if (assignees?.ownerId === personnelId) return "owner";
  return assignees?.supportIds?.includes(personnelId) ? "support" : undefined;
}

/** Missing historical attribution is not reconstructed from today's assignment. */
export function recordedParticipation(activity: TaskActivity | undefined, personnelId: string, userId: string): "owner" | "support" | undefined {
  const attribution = activity?.workAttribution;
  if (!personnelId || !userId || attribution?.personnelId !== personnelId || attribution.userId !== userId) return undefined;
  return attribution.participation === "owner" || attribution.participation === "support" ? attribution.participation : undefined;
}
