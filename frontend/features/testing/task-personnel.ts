import type { TestPersonnel } from "../../../src/release-testing/types.js";
import type { SelectOption } from "../../shared/Select.js";

/** All task roles select from the same configured people, including saved unavailable choices. */
export function taskPersonnelOptions(personnel: TestPersonnel[], selectedIds: string[] = []): SelectOption[] {
  const selected = new Set(selectedIds.filter(Boolean));
  const options: SelectOption[] = personnel.filter(person => person.enabled || selected.has(person.id))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    .map(person => ({
      value: person.id, label: person.name, disabled: !person.enabled,
      description: [person.department, person.position, `userid：${person.userId}`, !person.enabled ? "已停用" : ""].filter(Boolean).join(" · "),
    }));
  const available = new Set(options.map(option => option.value));
  for (const id of selected) {
    if (!available.has(id)) options.push({ value: id, label: "人员已移除", description: id, disabled: true });
  }
  return options;
}
