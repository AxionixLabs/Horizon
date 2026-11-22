import type { CompatibilityCategory, CompatibilitySystem, CompatibilityVersion } from "./types.js";

function versions(systemId: string, labels: string[]): CompatibilityVersion[] {
  return labels.map((label, sortOrder) => ({ id: `${systemId}-${label.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`, label, enabled: true, sortOrder }));
}

function system(id: string, label: string, category: CompatibilityCategory, targetPlatforms: string[], labels: string[], sortOrder: number): CompatibilitySystem {
  return { id, label, category, targetPlatforms, enabled: true, sortOrder, versions: versions(id, labels) };
}

/** First-run official terminal catalog. Names and versions are fixed; only enabled state is configurable. */
export const DEFAULT_COMPATIBILITY_MATRIX: CompatibilitySystem[] = [
  system("ios", "iOS", "mobile", ["ios"], ["15", "16", "17", "18", "26", "27"], 0),
  system("ipados", "iPadOS", "tablet", ["ipados"], ["15", "16", "17", "18", "26", "27"], 0),
  system("android", "Android", "mobile", ["android", "android-tablet"], ["10", "11", "12", "13", "14", "15", "16", "17"], 2),
  system("android-tablet", "Android 平板", "tablet", ["android-tablet"], ["10", "11", "12", "13", "14", "15", "16", "17"], 1),
  system("harmonyos", "HarmonyOS", "mobile", ["harmonyos"], ["2", "3", "4", "5", "NEXT"], 4),
  system("macos", "macOS", "desktop", ["macos"], ["12", "13", "14", "15", "26", "27"], 5),
  system("windows", "Windows", "desktop", ["windows"], ["10", "11"], 6),
];

export function cloneCompatibilityMatrix(matrix = DEFAULT_COMPATIBILITY_MATRIX): CompatibilitySystem[] {
  return structuredClone(matrix);
}
