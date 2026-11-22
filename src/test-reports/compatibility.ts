import { platformLabel, type TargetPlatformId } from "../release-testing/catalog.js";
import type { CompatibilityRule, ReportPlatformResult, TestReportModel } from "./types.js";

export interface ReportCompatibilityGroup {
  platform: TargetPlatformId;
  label: string;
  targets: ReportPlatformResult[];
  devices: CompatibilityRule[];
}

/** Platform identities and ordering come from the frozen task configuration. */
export function groupReportCompatibility(model: TestReportModel): ReportCompatibilityGroup[] {
  const groups = new Map<TargetPlatformId, ReportCompatibilityGroup>();
  for (const target of model.platformResults) {
    let group = groups.get(target.platform);
    if (!group) {
      group = { platform: target.platform, label: platformLabel(target.platform), targets: [], devices: [] };
      groups.set(target.platform, group);
    }
    group.targets.push(target);
  }
  for (const device of model.compatibilityTargets) {
    if (device.enabled) groups.get(device.platform)?.devices.push(device);
  }
  return [...groups.values()];
}
