import { platformLabel, type TargetPlatformId } from "../release-testing/catalog.js";
import type { ReportCompatibilitySystem, ReportPlatformResult, TestReportModel } from "./types.js";

export interface ReportCompatibilityGroup {
  platform: TargetPlatformId;
  label: string;
  targets: ReportPlatformResult[];
  systems: Array<ReportCompatibilitySystem & { taskTitles?: string[] }>;
  /** The display hierarchy for combined reports: requirement -> platform -> systems. */
  tasks: ReportCompatibilityTask[];
}

export interface ReportCompatibilityTask {
  candidateId?: string;
  title?: string;
  targets: ReportPlatformResult[];
  systems: ReportCompatibilitySystem[];
}

/** Platform identities and ordering come from the frozen task configuration. */
export function groupReportCompatibility(model: TestReportModel): ReportCompatibilityGroup[] {
  const groups = new Map<TargetPlatformId, ReportCompatibilityGroup>();
  const sourceSystems = new Map<TargetPlatformId, ReportCompatibilitySystem[]>();
  for (const target of model.platformResults) {
    let group = groups.get(target.platform);
    if (!group) {
      group = { platform: target.platform, label: platformLabel(target.platform), targets: [], systems: [], tasks: [] };
      groups.set(target.platform, group);
    }
    group.targets.push(target);
  }
  for (const system of model.compatibilitySystems) {
    const group = groups.get(system.platform);
    if (!group) continue;
    sourceSystems.set(system.platform, [...(sourceSystems.get(system.platform) ?? []), system]);
    const existing = group.systems.find(item => item.systemId === system.systemId && item.versionId === system.versionId);
    if (existing) {
      if (system.taskTitle) existing.taskTitles = [...new Set([...(existing.taskTitles ?? []), system.taskTitle])];
    } else group.systems.push({ ...system, ...(system.taskTitle ? { taskTitles: [system.taskTitle] } : {}) });
  }
  for (const group of groups.values()) {
    const tasks = new Map<string, ReportCompatibilityTask>();
    const ensureTask = (value: Pick<ReportCompatibilityTask, "candidateId" | "title">) => {
      const key = `${value.candidateId ?? ""}\u0000${value.title ?? ""}`;
      const task = tasks.get(key) ?? { ...value, targets: [], systems: [] };
      tasks.set(key, task);
      return task;
    };
    for (const target of group.targets) {
      const task = ensureTask({ candidateId: target.candidateId, title: target.taskTitle });
      task.targets.push(target);
    }
    for (const system of sourceSystems.get(group.platform) ?? []) {
      const task = ensureTask({ candidateId: system.candidateId, title: system.taskTitle });
      if (!task.systems.some(item => item.systemId === system.systemId && item.versionId === system.versionId)) task.systems.push(system);
    }
    group.tasks = [...tasks.values()];
  }
  return [...groups.values()].filter(group => group.systems.length > 0);
}

/** Shared table schema for HTML, Word and Markdown. */
export function compatibilityTable(group: ReportCompatibilityGroup): { headers: string[]; rows: string[][]; summary: string; empty: string } {
  const combined = group.tasks.length > 1 || group.tasks.some(task => task.title);
  const rows = combined
    ? group.tasks.flatMap(task => task.systems.map(system => [task.title ?? "关联需求", system.system, system.version]))
    : group.systems.map(item => [item.system, item.version]);
  return {
    headers: combined ? ["覆盖需求", "系统", "版本"] : ["系统", "版本"], rows,
    summary: combined ? `${group.tasks.length} 个需求 · ${group.systems.length} 个系统版本` : `${group.systems.length} 个系统版本`,
    empty: "该平台测试方案尚未选择兼容系统",
  };
}
