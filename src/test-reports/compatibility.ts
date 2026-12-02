import { platformLabel, type TargetPlatformId } from "../release-testing/catalog.js";
import type { ReportCompatibilitySystem, ReportPlatformResult, TestReportModel } from "./types.js";

export interface ReportCompatibilityGroup {
  platform: TargetPlatformId;
  label: string;
  targets: ReportPlatformResult[];
  systems: Array<ReportCompatibilitySystem & { taskTitles?: string[] }>;
}

/** Platform identities and ordering come from the frozen task configuration. */
export function groupReportCompatibility(model: TestReportModel): ReportCompatibilityGroup[] {
  const groups = new Map<TargetPlatformId, ReportCompatibilityGroup>();
  for (const target of model.platformResults) {
    let group = groups.get(target.platform);
    if (!group) {
      group = { platform: target.platform, label: platformLabel(target.platform), targets: [], systems: [] };
      groups.set(target.platform, group);
    }
    group.targets.push(target);
  }
  for (const system of model.compatibilitySystems) {
    const group = groups.get(system.platform);
    if (!group) continue;
    const existing = group.systems.find(item => item.systemId === system.systemId && item.versionId === system.versionId);
    if (existing) {
      if (system.taskTitle) existing.taskTitles = [...new Set([...(existing.taskTitles ?? []), system.taskTitle])];
    } else group.systems.push({ ...system, ...(system.taskTitle ? { taskTitles: [system.taskTitle] } : {}) });
  }
  return [...groups.values()].filter(group => group.systems.length > 0);
}

/** Shared table schema for HTML, Word and Markdown. */
export function compatibilityTable(group: ReportCompatibilityGroup): { headers: string[]; rows: string[][]; summary: string; empty: string } {
  const combined = group.systems.some(item => item.taskTitles?.length);
  return {
    headers: ["系统", "版本", ...(combined ? ["覆盖需求"] : [])], rows: group.systems.map(item => [item.system, item.version, ...(combined ? [(item.taskTitles ?? []).join("、")] : [])]),
    summary: `${group.systems.length} 个系统版本`, empty: "该平台测试方案尚未选择兼容系统",
  };
}
