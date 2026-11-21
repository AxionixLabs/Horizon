import type { TaskType, TestPriority, WorkflowBoard } from "../../../src/release-testing/types.js";

export interface NewTaskDraft {
  projectId: string;
  title: string;
  taskType: TaskType;
  ownerId: string;
  supportIds: string[];
  developerIds: string[];
  priority: TestPriority;
  plannedSubmitDate: string;
  plannedCompletionDate: string;
  actualCompletionDate: string;
  targetIds: string[];
}
export function projectTargets(board: WorkflowBoard, id: string) {
  const project = board.projects.find(value => value.id === id);
  return board.targets.filter(target => target.enabled && project?.targets.includes(target.id));
}
export function eligiblePeople(board: WorkflowBoard, role: "tester" | "developer") {
  return (board.personnel ?? []).filter(person => person.enabled && person.role === role).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}
export function initialTaskDraft(board: WorkflowBoard): NewTaskDraft {
  const projectId = board.projects[0]?.id ?? "";
  return { projectId, title: "", taskType: "需求测试", ownerId: "", supportIds: [], developerIds: [], priority: "P1", plannedSubmitDate: "", plannedCompletionDate: "", actualCompletionDate: "", targetIds: projectTargets(board, projectId).map(target => target.id) };
}
export function reconcileTaskDraft(board: WorkflowBoard, draft: NewTaskDraft) {
  const testers = new Set(eligiblePeople(board, "tester").map(person => person.id));
  const developers = new Set(eligiblePeople(board, "developer").map(person => person.id));
  const targets = new Set(projectTargets(board, draft.projectId).map(target => target.id));
  const next = { ...draft, projectId: board.projects.some(project => project.id === draft.projectId) ? draft.projectId : "", ownerId: testers.has(draft.ownerId) ? draft.ownerId : "", supportIds: draft.supportIds.filter(id => testers.has(id)), developerIds: draft.developerIds.filter(id => developers.has(id)), targetIds: draft.targetIds.filter(id => targets.has(id)) };
  const peopleChanged = next.ownerId !== draft.ownerId || next.supportIds.length !== draft.supportIds.length || next.developerIds.length !== draft.developerIds.length;
  const scopeChanged = next.projectId !== draft.projectId || next.targetIds.length !== draft.targetIds.length;
  return { draft: peopleChanged || scopeChanged ? next : draft, peopleChanged, scopeChanged };
}
export function taskFormData(board: WorkflowBoard, draft: NewTaskDraft) {
  const names = (ids: string[]) => ids.map(id => board.personnel!.find(person => person.id === id)!.name);
  const body = new FormData();
  for (const field of ["projectId", "taskType", "title", "priority", "plannedSubmitDate", "plannedCompletionDate", "actualCompletionDate"] as const) body.set(field, draft[field].trim());
  body.set("owner", names([draft.ownerId])[0]!);
  body.set("testSupports", JSON.stringify(names(draft.supportIds)));
  body.set("developers", JSON.stringify(names(draft.developerIds)));
  body.set("linkedTargets", JSON.stringify(draft.targetIds));
  return body;
}
