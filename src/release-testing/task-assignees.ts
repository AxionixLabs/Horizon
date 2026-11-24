import type { TaskAssignees, TestPersonnel } from "./types.js";
import { ReleaseTestingValidationError } from "./service.js";

export function normalizeAssignees(input: unknown, personnel: TestPersonnel[]) {
  let value: unknown = input;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { throw new ReleaseTestingValidationError("任务人员格式无效"); }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReleaseTestingValidationError("任务人员格式无效");
  const raw = value as Record<string, unknown>;
  const list = (items: unknown): string[] => {
    if (!Array.isArray(items) || items.length > 50 || !items.every(id => typeof id === "string" && id.length <= 160)) throw new ReleaseTestingValidationError("任务人员格式无效");
    return [...new Set(items as string[])];
  };
  if (typeof raw.ownerId !== "string" || !raw.ownerId) throw new ReleaseTestingValidationError("请选择任务主责");
  const assignees: TaskAssignees = { ownerId: raw.ownerId, supportIds: list(raw.supportIds), relatedIds: list(raw.relatedIds) };
  const name = (id: string) => {
    const person = personnel.find(person => person.id === id && person.enabled);
    if (!person) throw new ReleaseTestingValidationError("任务人员已失效，请重新选择");
    return person.name;
  };
  return { assignees, owner: name(assignees.ownerId), testSupports: assignees.supportIds.map(name), developers: assignees.relatedIds.map(name) };
}
