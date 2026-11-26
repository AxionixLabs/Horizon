import { platformLabel } from "../release-testing/catalog.js";
import type { CompatibilitySystem, ReleaseCandidate } from "../release-testing/types.js";
import type { ReportCompatibilitySystem, ReportPlatformResult } from "./types.js";

/** Resolve the task's selected versions, never the complete settings catalog. */
export function taskReportSources(candidate: Pick<ReleaseCandidate, "submissions" | "testing">, platforms: ReportPlatformResult[], matrix: CompatibilitySystem[]) {
  const systems: ReportCompatibilitySystem[] = [], warnings: string[] = [], clientVersions: string[] = [];
  for (const target of platforms) {
    const version = candidate.submissions?.[target.targetId]?.version?.trim();
    if (version) clientVersions.push(`${platformLabel(target.platform)} ${version}`);
    else warnings.push(`${platformLabel(target.platform)} 尚未填写提测版本号。`);
    const selected = [...new Set(candidate.testing?.[target.targetId]?.compatibilityVersionIds ?? [])];
    const configured = matrix.some(system => system.enabled && system.targetPlatforms.includes(target.platform) && system.versions.some(version => version.enabled));
    if (configured && !selected.length) warnings.push(`${platformLabel(target.platform)} 测试方案尚未选择兼容系统。`);
    for (const id of selected) {
      const system = matrix.find(item => item.targetPlatforms.includes(target.platform) && item.versions.some(version => version.id === id));
      const version = system?.versions.find(item => item.id === id);
      if (!system || !version) { warnings.push(`${platformLabel(target.platform)} 已选兼容版本 ${id} 无法在当前矩阵中解析，请核对测试方案。`); continue; }
      systems.push({ targetId: target.targetId, platform: target.platform, systemId: system.id, versionId: version.id, system: system.label, version: version.label });
      if (!system.enabled || !version.enabled) warnings.push(`${system.label} ${version.label} 已停用，报告仍保留任务已选范围，请复核。`);
    }
  }
  return { systems, warnings, clientVersions };
}
