import type { ReleaseCandidate, ReleaseTestingRepository, TestPersonnel, WorkflowProgress } from "./types.js";

export interface TaskActor {
  id?: string;
  displayName?: string;
  username?: string;
  roles: readonly string[];
  personnelUserId?: string;
}

export class TaskAccessDeniedError extends Error {
  constructor(message = "只有管理员和当前任务主责可以操作此任务") { super(message); }
}

export function isTaskAdministrator(actor: TaskActor | undefined): boolean {
  return Boolean(actor?.roles.some(role => role === "admin" || role === "super_admin"));
}

export function isTaskOwner(actor: TaskActor | undefined, task: Pick<ReleaseCandidate, "assignees"> | undefined,
  personnel: readonly Pick<TestPersonnel, "id" | "userId" | "enabled">[]): boolean {
  return Boolean(actor?.personnelUserId && task?.assignees?.ownerId
    && personnel.some(person => person.id === task.assignees!.ownerId && person.enabled && person.userId === actor.personnelUserId));
}

export async function isStoredTaskOwner(repository: ReleaseTestingRepository, id: string, actor: TaskActor | undefined): Promise<boolean> {
  const [task, personnel] = await Promise.all([repository.findCandidate(id), repository.listPersonnel()]);
  return isTaskOwner(actor, task, personnel);
}

export async function requireReportOwner(repository: ReleaseTestingRepository, id: string, actor: TaskActor | undefined): Promise<void> {
  const [task, personnel] = await Promise.all([repository.findCandidate(id), repository.listPersonnel()]);
  const reason = reportOwnerBlockedReason(actor, task, personnel);
  if (reason) throw new TaskAccessDeniedError(reason);
}

export function taskOwnerIssue(task: Pick<ReleaseCandidate, "assignees"> | undefined, personnel: readonly Pick<TestPersonnel, "id" | "enabled" | "userId">[]): string | undefined {
  if (!task?.assignees?.ownerId) return "尚未分配主责，请联系管理员分配";
  const person = personnel.find(person => person.id === task.assignees!.ownerId);
  if (!person?.enabled || !person.userId) return "任务主责已停用或失效，请联系管理员重新分配";
}

export function reportOwnerBlockedReason(actor: TaskActor | undefined, task: Pick<ReleaseCandidate, "assignees"> | undefined, personnel: readonly Pick<TestPersonnel, "id" | "enabled" | "userId">[]): string | undefined {
  if (isTaskOwner(actor, task, personnel)) return;
  return taskOwnerIssue(task, personnel) ?? "仅当前任务主责可以生成、编辑和申请签发报告";
}

export function taskReadOnlyReason(actor: TaskActor | undefined, task: Pick<ReleaseCandidate, "assignees" | "archivedAt"> | undefined, personnel: readonly Pick<TestPersonnel, "id" | "enabled" | "userId">[]): string | undefined {
  if (!task) return "任务不存在";
  if (task.archivedAt) return "任务已归档，仅供查看";
  if (canOperateTask(actor, task, personnel)) return;
  return taskOwnerIssue(task, personnel) ?? (!actor?.personnelUserId ? "当前账号未绑定人员，请联系管理员绑定后操作" : "只有管理员和当前任务主责可以操作此任务");
}

/** Ownership is checked separately; launch and submission confirmation remain administrator actions. */
export function canAdvanceTaskStage(actor: TaskActor | undefined, progress: WorkflowProgress | undefined): boolean {
  return isTaskAdministrator(actor) || Boolean(actor && progress && ["test-ready", "test-running", "pre-release-running", "install-running", "development-ready", "development-running", "self-testing"].includes(progress));
}

/** Ownership is an exact account-to-directory binding, never a display-name match. */
export function canOperateTask(actor: TaskActor | undefined, task: Pick<ReleaseCandidate, "assignees" | "archivedAt"> | undefined,
  personnel: readonly Pick<TestPersonnel, "id" | "userId" | "enabled">[]): boolean {
  if (!actor || !task || task.archivedAt) return false;
  if (isTaskAdministrator(actor)) return true;
  return isTaskOwner(actor, task, personnel);
}

/** Call inside the candidate lock for mutations so a reassigned owner cannot keep writing. */
export async function requireTaskOperator(repository: ReleaseTestingRepository, id: string, actor: TaskActor): Promise<void> {
  const [task, personnel] = await Promise.all([repository.findCandidate(id), repository.listPersonnel()]);
  const reason = taskReadOnlyReason(actor, task, personnel);
  if (reason) throw new TaskAccessDeniedError(reason);
}

export async function canOperateStoredTask(repository: ReleaseTestingRepository, id: string, actor: TaskActor): Promise<boolean> {
  const [task, personnel] = await Promise.all([repository.findCandidate(id), repository.listPersonnel()]);
  return canOperateTask(actor, task, personnel);
}
