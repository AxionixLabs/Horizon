import type { CompatibilityCategory, CompatibilitySystem, CompatibilityVersion, PlatformTesting, SoftwareTarget } from "./types.js";
import { ERP_PLATFORM_IDS } from "./catalog.js";

function versions(systemId: string, labels: string[]): CompatibilityVersion[] {
  return labels.map((label, sortOrder) => ({ id: `${systemId}-${label.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`, label, enabled: true, sortOrder }));
}

function system(id: string, label: string, category: CompatibilityCategory, targetPlatforms: string[], labels: string[], sortOrder: number): CompatibilitySystem {
  return { id, label, category, targetPlatforms, enabled: true, sortOrder, versions: versions(id, labels) };
}

/** First-run system and browser catalog. Only enabled state is configurable. */
export const DEFAULT_COMPATIBILITY_MATRIX: CompatibilitySystem[] = [
  system("ios", "iOS", "mobile", ["ios"], ["15", "16", "17", "18", "26", "27"], 0),
  system("ipados", "iPadOS", "tablet", ["ipados"], ["15", "16", "17", "18", "26", "27"], 0),
  system("android", "Android", "mobile", ["android", "android-tablet"], ["10", "11", "12", "13", "14", "15", "16", "17"], 2),
  system("android-tablet", "Android 平板", "tablet", ["android-tablet"], ["10", "11", "12", "13", "14", "15", "16", "17"], 1),
  system("harmonyos", "HarmonyOS", "mobile", ["harmonyos"], ["2", "3", "4", "5", "NEXT"], 4),
  system("macos", "macOS", "desktop", ["macos"], ["12", "13", "14", "15", "26", "27"], 5),
  system("windows", "Windows", "desktop", ["windows"], ["10", "11"], 6),
  system("browser", "浏览器", "desktop", [...ERP_PLATFORM_IDS], ["Chrome", "Edge", "Safari", "Firefox"], 7),
];

export function cloneCompatibilityMatrix(matrix = DEFAULT_COMPATIBILITY_MATRIX): CompatibilitySystem[] {
  return structuredClone(matrix);
}

/** Use configured order everywhere without mutating stored settings or task selections. */
export function orderedCompatibilityMatrix(matrix: CompatibilitySystem[]): CompatibilitySystem[] {
  return [...matrix].sort((left, right) => left.sortOrder - right.sortOrder)
    .map(system => ({ ...system, versions: [...system.versions].sort((left, right) => left.sortOrder - right.sortOrder) }));
}

/** Freeze defaults only for an unconfigured plan; [] is an intentional empty selection. */
export function withDefaultCompatibility(testing: Record<string, PlatformTesting> | undefined, targets: SoftwareTarget[], matrix: CompatibilitySystem[]): Record<string, PlatformTesting> {
  const result = { ...testing };
  const ordered = orderedCompatibilityMatrix(matrix);
  for (const target of targets) {
    if (result[target.id]?.compatibilityVersionIds !== undefined) continue;
    const versionIds = ordered.filter(system => system.enabled && system.targetPlatforms.includes(target.platform))
      .flatMap(system => system.versions.filter(version => version.enabled).map(version => version.id));
    result[target.id] = { ...result[target.id], compatibilityVersionIds: [...new Set(versionIds)] };
  }
  return result;
}
