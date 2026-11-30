import type { TaskType, TestPriority, WorkflowBoard } from "../../../src/release-testing/types.js";

export interface NewTaskDraft {
  projectId: string;
  title: string;
  taskType: TaskType;
  ownerId: string;
  supportIds: string[];
  relatedIds: string[];
  priority: TestPriority;
  targetIds: string[];
}
export function projectTargets(board: WorkflowBoard, id: string) {
  const project = board.projects.find(value => value.id === id);
  return board.targets.filter(target => target.enabled && project?.targets.includes(target.id));
}
export function initialTaskDraft(board: WorkflowBoard): NewTaskDraft {
  const projectId = board.projects[0]?.id ?? "";
  return { projectId, title: "", taskType: "需求测试", ownerId: "", supportIds: [], relatedIds: [], priority: "P1", targetIds: projectTargets(board, projectId).map(target => target.id) };
}
export function reconcileTaskDraft(board: WorkflowBoard, draft: NewTaskDraft) {
  const people = new Set((board.personnel ?? []).filter(person => person.enabled).map(person => person.id));
  const targets = new Set(projectTargets(board, draft.projectId).map(target => target.id));
  const next = { ...draft, projectId: board.projects.some(project => project.id === draft.projectId) ? draft.projectId : "", ownerId: people.has(draft.ownerId) ? draft.ownerId : "", supportIds: draft.supportIds.filter(id => people.has(id)), relatedIds: draft.relatedIds.filter(id => people.has(id)), targetIds: draft.targetIds.filter(id => targets.has(id)) };
  const peopleChanged = next.ownerId !== draft.ownerId || next.supportIds.length !== draft.supportIds.length || next.relatedIds.length !== draft.relatedIds.length;
  const scopeChanged = next.projectId !== draft.projectId || next.targetIds.length !== draft.targetIds.length;
  return { draft: peopleChanged || scopeChanged ? next : draft, peopleChanged, scopeChanged };
}
export function taskFormData(board: WorkflowBoard, draft: NewTaskDraft, notifyOwner = true) {
  const names = (ids: string[]) => ids.map(id => board.personnel!.find(person => person.id === id)!.name);
  const body = new FormData();
  for (const field of ["projectId", "taskType", "title", "priority"] as const) body.set(field, draft[field].trim());
  body.set("notifyOwner", String(notifyOwner));
  body.set("owner", draft.ownerId ? names([draft.ownerId])[0]! : "");
  body.set("assignees", JSON.stringify({ ownerId: draft.ownerId, supportIds: draft.supportIds, relatedIds: draft.relatedIds }));
  body.set("testSupports", JSON.stringify(names(draft.supportIds)));
  body.set("developers", JSON.stringify(names(draft.relatedIds)));
  body.set("linkedTargets", JSON.stringify(draft.targetIds));
  return body;
}
