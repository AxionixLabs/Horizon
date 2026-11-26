import { platformLabel, type TargetPlatformId } from "../release-testing/catalog.js";
import type { CompatibilityRule, ReportCompatibilitySystem, ReportPlatformResult, TestReportModel } from "./types.js";

export interface ReportCompatibilityGroup {
  platform: TargetPlatformId;
  label: string;
  targets: ReportPlatformResult[];
  devices: CompatibilityRule[];
  systems?: ReportCompatibilitySystem[];
}

/** Platform identities and ordering come from the frozen task configuration. */
export function groupReportCompatibility(model: TestReportModel): ReportCompatibilityGroup[] {
  const groups = new Map<TargetPlatformId, ReportCompatibilityGroup>();
  for (const target of model.platformResults) {
    let group = groups.get(target.platform);
    if (!group) {
      group = { platform: target.platform, label: platformLabel(target.platform), targets: [], devices: [], ...(model.compatibilitySystems ? { systems: [] } : {}) };
      groups.set(target.platform, group);
    }
    group.targets.push(target);
  }
  for (const device of model.compatibilityTargets) {
    if (device.enabled) groups.get(device.platform)?.devices.push(device);
  }
  for (const system of model.compatibilitySystems ?? []) {
    const group = groups.get(system.platform);
    if (group && !group.systems?.some(item => item.versionId === system.versionId)) group.systems?.push(system);
  }
  return [...groups.values()].filter(group => (group.systems?.length ?? group.devices.length) > 0);
}

/** Shared table schema for HTML, Word and Markdown; older frozen reports retain device columns. */
export function compatibilityTable(group: ReportCompatibilityGroup): { headers: string[]; rows: string[][]; summary: string; empty: string } {
  return group.systems ? {
    headers: ["系统", "版本"], rows: group.systems.map(item => [item.system, item.version]),
    summary: `${group.systems.length} 个系统版本`, empty: "该平台测试方案尚未选择兼容系统",
  } : {
    headers: ["品牌 / 类型", "设备型号", "系统版本"], rows: group.devices.map(item => [item.deviceType, item.model, item.systemVersion]),
    summary: `${group.devices.length} 款机型`, empty: "该平台尚未配置兼容机型",
  };
}
