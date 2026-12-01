import { TARGET_PLATFORM_IDS } from "../release-testing/catalog.js";
import type { TargetPlatformId } from "../release-testing/catalog.js";
import type { ReportRequirementSelection, ReportScopeInput } from "./types.js";

/** Every applicable requirement must be ready; absence is explicitly not applicable. */
export function releasePlatformOptions(requirements: ReportRequirementSelection[]) {
  return TARGET_PLATFORM_IDS.filter(platform => requirements.some(task => task.targets.some(target => target.platform === platform))).map(platform => {
    const members = requirements.map(task => {
      const targets = task.targets.filter(target => target.platform === platform);
      return { candidateId: task.candidateId, title: task.title, applicable: targets.length > 0,
        ready: targets.length > 0 && targets.every(target => target.ready),
        reason: [...new Set(targets.filter(target => !target.ready).map(target => target.phase || "内测未完成"))].join("、") };
    });
    const applicable = members.filter(member => member.applicable);
    return { platform, members, total: applicable.length, completed: applicable.filter(member => member.ready).length,
      ready: applicable.length > 0 && applicable.every(member => member.ready) };
  });
}

export function releaseRequirementScopes(requirements: ReportRequirementSelection[], platforms: readonly TargetPlatformId[]): ReportScopeInput[] {
  return requirements.map(task => ({ candidateId: task.candidateId,
    targetIds: [...new Set(task.targets.filter(target => platforms.includes(target.platform)).map(target => target.id))].sort() }));
}
