import type { ReleaseCandidate, ReleaseTestingRepository, TestPersonnel, WorkflowProgress } from "./types.js";

export interface TaskActor {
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
  if (!await isStoredTaskOwner(repository, id, actor)) throw new TaskAccessDeniedError("仅当前任务主责可以生成、编辑和申请签发报告");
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
  if (!await canOperateStoredTask(repository, id, actor)) throw new TaskAccessDeniedError();
}

export async function canOperateStoredTask(repository: ReleaseTestingRepository, id: string, actor: TaskActor): Promise<boolean> {
  const [task, personnel] = await Promise.all([repository.findCandidate(id), repository.listPersonnel()]);
  return canOperateTask(actor, task, personnel);
}
