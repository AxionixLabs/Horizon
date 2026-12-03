import type { TaskType, TestPriority, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { ProjectBusiness } from "../../../src/release-testing/project-business.js";
import { availableDefaultRelatedIds } from "../../../src/release-testing/task-defaults.js";
import { defaultTaskType } from "../../../src/release-testing/task-types.js";

export interface NewTaskDraft {
  projectId: string;
  title: string;
  taskType: TaskType;
  taskTypeSelected: boolean;
  ownerId: string;
  supportIds: string[];
  relatedIds: string[];
  manualRelatedIds: string[];
  defaultBusiness?: ProjectBusiness;
  priority: TestPriority;
  targetIds: string[];
}
export function projectTargets(board: WorkflowBoard, id: string) {
  const project = board.projects.find(value => value.id === id);
  return board.targets.filter(target => target.enabled && project?.targets.includes(target.id));
}
export function initialTaskDraft(_board: WorkflowBoard): NewTaskDraft {
  return { projectId: "", title: "", taskType: defaultTaskType(), taskTypeSelected: false, ownerId: "", supportIds: [], relatedIds: [], manualRelatedIds: [], priority: "P1", targetIds: [] };
}

export function selectTaskType(draft: NewTaskDraft, taskType: TaskType): NewTaskDraft {
  return { ...draft, taskType, taskTypeSelected: true };
}

export function selectTaskProject(board: WorkflowBoard, draft: NewTaskDraft, projectId: string): NewTaskDraft {
  const business = board.projects.find(project => project.id === projectId)?.business;
  const next = { ...draft, projectId, taskType: draft.taskTypeSelected ? draft.taskType : defaultTaskType(business), targetIds: projectTargets(board, projectId).map(target => target.id) };
  if (business === draft.defaultBusiness) return next;
  const defaults = business ? availableDefaultRelatedIds(board.taskDefaults, business, board.personnel ?? []) : [];
  return { ...next, defaultBusiness: business, relatedIds: [...new Set([...defaults, ...draft.manualRelatedIds])] };
}

export function selectTaskRelatedIds(draft: NewTaskDraft, relatedIds: string[]): NewTaskDraft {
  const manual = [...draft.manualRelatedIds, ...relatedIds.filter(id => !draft.relatedIds.includes(id))];
  return { ...draft, relatedIds, manualRelatedIds: [...new Set(manual)].filter(id => relatedIds.includes(id)) };
}

export function reconcileTaskDraft(board: WorkflowBoard, draft: NewTaskDraft) {
  const project = board.projects.find(project => project.id === draft.projectId);
  const scoped = project?.business === draft.defaultBusiness ? draft : selectTaskProject(board, draft, project?.id ?? "");
  const people = new Set((board.personnel ?? []).filter(person => person.enabled).map(person => person.id));
  const targets = new Set(projectTargets(board, scoped.projectId).map(target => target.id));
  const next = { ...scoped, projectId: project?.id ?? "", ownerId: people.has(scoped.ownerId) ? scoped.ownerId : "", supportIds: scoped.supportIds.filter(id => people.has(id)), relatedIds: scoped.relatedIds.filter(id => people.has(id)), manualRelatedIds: scoped.manualRelatedIds.filter(id => people.has(id)), targetIds: scoped.targetIds.filter(id => targets.has(id)) };
  const peopleChanged = next.ownerId !== draft.ownerId || next.supportIds.length !== draft.supportIds.length || JSON.stringify(next.relatedIds) !== JSON.stringify(draft.relatedIds);
  const scopeChanged = next.projectId !== draft.projectId || next.defaultBusiness !== draft.defaultBusiness || next.targetIds.length !== draft.targetIds.length;
  return { draft: peopleChanged || scopeChanged ? next : draft, peopleChanged, scopeChanged };
}
export function taskFormData(board: WorkflowBoard, draft: NewTaskDraft) {
  const names = (ids: string[]) => ids.map(id => board.personnel!.find(person => person.id === id)!.name);
  const body = new FormData();
  for (const field of ["projectId", "taskType", "title", "priority"] as const) body.set(field, draft[field].trim());
  body.set("owner", draft.ownerId ? names([draft.ownerId])[0]! : "");
  body.set("assignees", JSON.stringify({ ownerId: draft.ownerId, supportIds: draft.supportIds, relatedIds: draft.relatedIds }));
  body.set("testSupports", JSON.stringify(names(draft.supportIds)));
  body.set("developers", JSON.stringify(names(draft.relatedIds)));
  body.set("linkedTargets", JSON.stringify(draft.targetIds));
  return body;
}
