import type { ReleaseTestingRepository } from "../release-testing/types.js";
import type { WorkFact } from "../workflows/types.js";
import { WorkflowError } from "../workflows/types.js";
import { hash, object } from "../workflows/validation.js";

/** An operation proves who recorded a change, not who performed every task or how long it took. */
export class PersonalTaskFacts {
  constructor(private readonly repository: Pick<ReleaseTestingRepository, "personalActivity">) {}
  async read(actorId: string, from: string, until: string): Promise<WorkFact[]> {
    const rows = await this.repository.personalActivity({ actorId, from, until, limit: 51 });
    if (rows.length > 50) throw new WorkflowError("too_many_facts", 422);
    return rows.map(row => {
      const { evidence } = row, activity = evidence.activity;
      if (!activity || activity.actor.id !== actorId || (activity.type !== "progress" && activity.type !== "advance")) throw new WorkflowError("invalid_facts");
      const data = object({ taskId: row.taskId, taskTitle: row.taskTitle, attribution: "本人记录的进度变化，不代表全部工作由本人完成",
        platform: activity.platformLabel, type: activity.type, before: activity.before, after: activity.after, note: activity.note ?? "" });
      return { id: evidence.id, source: "task-activity", sourceId: evidence.id, revision: hash(data), actorId,
        subjectIds: [actorId], projectId: row.projectId, occurredAt: new Date(evidence.createdAt).toISOString(),
        recordedAt: new Date(evidence.createdAt).toISOString(), data };
    });
  }
}
