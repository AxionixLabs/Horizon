import { createHash } from "node:crypto";
import type { TaskPerson } from "./people.js";
import type { WebTask } from "./tasks.js";

export type TaskSnapshot = Record<string, string>;
function peopleKey(people?: TaskPerson[]): string[] {
  return [...new Set((people ?? []).map(person => person.userId
    ? `${person.corpId ?? ""}:${person.userId}` : person.name ?? ""))].sort();
}

export function snapshot(task: WebTask): TaskSnapshot {
  const fields = { "任务名称": task.name, "需求内容": task.details, "所属系统": task.system, "状态": task.status,
    "需求方": peopleKey(task.requesters), "产品": peopleKey(task.products), "开发": peopleKey(task.developers) };
  return Object.fromEntries(Object.entries(fields).map(([key, value]) =>
    [key, createHash("sha256").update(JSON.stringify(value)).digest("hex")]));
}

export function changes(tasks: WebTask[], snapshots: Record<string, TaskSnapshot>): WebTask[] {
  const known = new Map(Object.entries(snapshots));
  const result: WebTask[] = [];
  for (const task of tasks) {
    const previous = known.get(task.id);
    const fields = Object.entries(snapshot(task)).filter(([key, hash]) => previous?.[key] !== hash).map(([key]) => key);
    if (!previous || fields.length) result.push({ ...task, change: { kind: previous ? "updated" : "created", fields: previous ? fields : [] } });
  }
  return result;
}
