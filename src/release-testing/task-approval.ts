import { createHash } from "node:crypto";
import type { ReleaseCandidate } from "./types.js";

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
}

function fingerprint(value: unknown): string {
  const normalized: unknown = JSON.parse(JSON.stringify(value, (key, item: unknown) => {
    if (key === "updatedAt") return undefined;
    if ((key === "linkedTargets" || key === "linkedApps") && Array.isArray(item)) return [...item].sort();
    return item;
  }));
  return createHash("sha256").update(stable(normalized), "utf8").digest("hex");
}

/** Freeze common task facts plus exactly the platforms covered by a report. */
export function scopedTaskFacts(candidate: ReleaseCandidate, targetIds: string[], includeProgress = true) {
  const ids = [...new Set(targetIds)].sort();
  return {
    id: candidate.id, projectId: candidate.projectId, title: candidate.title, taskType: candidate.taskType,
    priority: candidate.priority, owner: candidate.owner, testSupports: candidate.testSupports, developers: candidate.developers,
    assignees: candidate.assignees, requirement: candidate.requirement,
    plannedSubmitDate: candidate.plannedSubmitDate, plannedCompletionDate: candidate.plannedCompletionDate, actualCompletionDate: candidate.actualCompletionDate,
    sharedAttachments: candidate.attachmentRevisions?.["*"],
    platforms: ids.map(targetId => ({ targetId, linked: candidate.linkedTargets.includes(targetId),
      submission: candidate.submissions?.[targetId], testing: candidate.testing?.[targetId],
      attachments: candidate.attachmentRevisions?.[targetId],
      ...(includeProgress ? { progress: candidate.targetProgress?.[targetId], corrections: candidate.stageCorrections?.filter(item => item.targetId === targetId) } : {}),
    })),
  };
}

export function scopedTaskFingerprint(candidate: ReleaseCandidate, targetIds: string[], includeProgress = true): string {
  return fingerprint(scopedTaskFacts(candidate, targetIds, includeProgress));
}
