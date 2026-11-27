import type { TestReportModel } from "../types.js";

export const reportPriorityKey = (value: number): string => [1, 2, 3, 4].includes(value) ? String(value) : "unclassified";

export function reportPriorities(model: TestReportModel) {
  const priorities = [1, 2, 3, 4].map((priority, index) => ({ key: String(priority), label: `P${priority}`, count: model.bugs.filter(bug => bug.priority === priority).length, color: ["#e7af86", "#b6c6af", "#879e8c", "#708a80"][index]! }));
  const unknown = model.bugs.filter(bug => ![1, 2, 3, 4].includes(bug.priority)).length;
  if (unknown) priorities.push({ key: "unclassified", label: "未分级", count: unknown, color: "#a7aaa4" });
  return priorities;
}
