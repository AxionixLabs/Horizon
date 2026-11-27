import { platformLabel } from "../release-testing/catalog.js";
import { orderedCompatibilityMatrix } from "../release-testing/compatibility.js";
import type { CompatibilitySystem, ReleaseCandidate } from "../release-testing/types.js";
import type { ReportCompatibilitySystem, ReportPlatformResult } from "./types.js";

/** Resolve the task's selected versions, never the complete settings catalog. */
export function taskReportSources(candidate: Pick<ReleaseCandidate, "submissions" | "testing">, platforms: ReportPlatformResult[], matrix: CompatibilitySystem[]) {
  const systems: ReportCompatibilitySystem[] = [], warnings: string[] = [], clientVersions: string[] = [];
  const ordered = orderedCompatibilityMatrix(matrix);
  for (const target of platforms) {
    const version = candidate.submissions?.[target.targetId]?.version?.trim();
    if (version) clientVersions.push(`${platformLabel(target.platform)} ${version}`);
    else warnings.push(`${platformLabel(target.platform)} 尚未填写提测版本号。`);
    const selected = [...new Set(candidate.testing?.[target.targetId]?.compatibilityVersionIds ?? [])];
    const configured = matrix.some(system => system.enabled && system.targetPlatforms.includes(target.platform) && system.versions.some(version => version.enabled));
    if (configured && !selected.length) warnings.push(`${platformLabel(target.platform)} 测试方案尚未选择兼容系统。`);
    const resolved = new Set<string>();
    for (const system of ordered.filter(item => item.targetPlatforms.includes(target.platform))) {
      for (const version of system.versions) {
        if (!selected.includes(version.id) || resolved.has(version.id)) continue;
        resolved.add(version.id);
        systems.push({ targetId: target.targetId, platform: target.platform, systemId: system.id, versionId: version.id, system: system.label, version: version.label });
        if (!system.enabled || !version.enabled) warnings.push(`${system.label} ${version.label} 已停用，报告仍保留任务已选范围，请复核。`);
      }
    }
    for (const id of selected.filter(id => !resolved.has(id))) warnings.push(`${platformLabel(target.platform)} 已选兼容版本 ${id} 无法在当前矩阵中解析，请核对测试方案。`);
  }
  return { systems, warnings, clientVersions };
}
