import type { ReleaseTestingRepository } from "../release-testing/types.js";
import type { ApiPrincipal } from "../core/http-routes.js";
import { recordedParticipation, taskParticipation } from "../release-testing/task-participation.js";
import type { FactSnapshot, WorkFact } from "../workflows/types.js";
import { WorkflowError } from "../workflows/types.js";
import { hash, object } from "../workflows/validation.js";

/** An operation proves who recorded a change, not who performed every task or how long it took. */
export class PersonalTaskFacts {
  constructor(private readonly repository: Pick<ReleaseTestingRepository, "personalActivity" | "listPersonnel" | "findCandidate">) {}
  private async personnelId(principal: Pick<ApiPrincipal, "id" | "personnelUserId">): Promise<string> {
    if (!principal.personnelUserId) throw new WorkflowError("personnel_unbound", 422);
    const matches = (await this.repository.listPersonnel()).filter(person => person.enabled && person.userId === principal.personnelUserId);
    if (matches.length !== 1) throw new WorkflowError("personnel_unbound", 422);
    return matches[0]!.id;
  }
  async read(principal: Pick<ApiPrincipal, "id" | "personnelUserId">, from: string, until: string): Promise<WorkFact[]> {
    const actorId = principal.id, personnelId = await this.personnelId(principal);
    const rows = await this.repository.personalActivity({ actorId, personnelId, personnelUserId: principal.personnelUserId!, from, until, limit: 51 });
    if (rows.length > 50) throw new WorkflowError("too_many_facts", 422);
    const platformKey = (row: typeof rows[number]) => {
      const activity = row.evidence.activity;
      const platform = activity?.type === "progress" || activity?.type === "advance" ? activity.platform : "";
      return JSON.stringify([row.taskId, row.evidence.targetId ?? platform]);
    };
    const latest = new Map<string, number>();
    for (const row of rows) latest.set(platformKey(row), Math.max(latest.get(platformKey(row)) ?? -Infinity, Date.parse(row.evidence.createdAt)));
    return rows.map(row => {
      const { evidence } = row, activity = evidence.activity, participation = recordedParticipation(activity, personnelId, principal.personnelUserId!);
      if (!participation || !taskParticipation(row.assignees, personnelId) || !activity || activity.actor.id !== actorId || (activity.type !== "progress" && activity.type !== "advance")) throw new WorkflowError("invalid_facts");
      const data = object({ taskId: row.taskId, taskTitle: row.taskTitle, projectName: row.projectName, attribution: "本人记录的进度变化，不代表全部工作由本人完成",
        personnelId, personnelBinding: hash([personnelId, principal.personnelUserId!]), participation,
        targetId: evidence.targetId ?? "", platformId: activity.platform, platform: activity.platformLabel,
        isLatestForPlatform: Date.parse(evidence.createdAt) === latest.get(platformKey(row)),
        type: activity.type, before: activity.before, after: activity.after, note: activity.note ?? "" });
      return { id: evidence.id, source: "task-activity", sourceId: evidence.id, revision: hash(data), actorId,
        subjectIds: [actorId], projectId: row.projectId, occurredAt: new Date(evidence.createdAt).toISOString(),
        recordedAt: new Date(evidence.createdAt).toISOString(), data };
    });
  }
  /** Recheck membership around generation; a role grant never widens personal sources. */
  async assertCurrent(principal: Pick<ApiPrincipal, "id" | "personnelUserId">, snapshot: FactSnapshot): Promise<void> {
    const facts = snapshot.facts;
    const personnelId = await this.personnelId(principal).catch(error => {
      if (error instanceof WorkflowError && error.code === "personnel_unbound") throw new WorkflowError("fact_out_of_scope", 409);
      throw error;
    });
    if (!facts.length || facts.some(fact => fact.actorId !== principal.id || fact.data.personnelId !== personnelId
      || fact.data.personnelBinding !== hash([personnelId, principal.personnelUserId!]))) throw new WorkflowError("fact_out_of_scope", 409);
    const taskIds = [...new Set(facts.map(fact => String(fact.data.taskId)))];
    const tasks = await Promise.all(taskIds.map(id => this.repository.findCandidate(id)));
    const byId = new Map(tasks.filter(task => task !== undefined).map(task => [task.id, task]));
    if (facts.some(fact => {
      const task = byId.get(String(fact.data.taskId));
      return !taskParticipation(task?.assignees, personnelId) || task?.projectId !== fact.projectId || task?.title !== fact.data.taskTitle;
    })) throw new WorkflowError("fact_out_of_scope", 409);
    const current = await this.read(principal, snapshot.scope.from, snapshot.scope.until).catch(error => {
      if (error instanceof WorkflowError && error.code === "too_many_facts") throw new WorkflowError("fact_sources_changed", 409);
      if (error instanceof WorkflowError && error.code === "personnel_unbound") throw new WorkflowError("fact_out_of_scope", 409);
      throw error;
    });
    const signature = (values: readonly WorkFact[]) => hash([...values].sort((left, right) => left.id.localeCompare(right.id)));
    if (signature(current) !== signature(facts)) throw new WorkflowError("fact_sources_changed", 409);
  }
}
