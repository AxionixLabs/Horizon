import { PROJECT_BUSINESSES, type ProjectBusiness } from "./project-business.js";
import type { TaskDefaults, TestPersonnel } from "./types.js";

export function emptyTaskDefaults(): TaskDefaults {
  return { app: { relatedIds: [] }, web: { relatedIds: [] }, productivity: { relatedIds: [] } };
}

/** Defaults only apply to people who can currently be selected for a new task. */
export function availableDefaultRelatedIds(defaults: TaskDefaults | undefined, business: ProjectBusiness, personnel: readonly TestPersonnel[]): string[] {
  const enabled = new Set(personnel.filter(person => person.enabled).map(person => person.id));
  return [...new Set(defaults?.[business].relatedIds ?? [])].filter(id => enabled.has(id));
}

export function availableTaskDefaults(defaults: TaskDefaults, personnel: readonly TestPersonnel[]): TaskDefaults {
  const result = emptyTaskDefaults();
  for (const { id } of PROJECT_BUSINESSES) result[id].relatedIds = availableDefaultRelatedIds(defaults, id, personnel);
  return result;
}
