export const TEST_PROJECT_GROUPS = [
  "Neewer Home",
  "Neewer Studio",
  "Neewer Flash",
  "Neewer Mic",
  "Neewer Teleprompter",
  "Neewer Control Center (NCC)",
  "Neewer Studio Tablet",
] as const;

export type TestProjectGroup = typeof TEST_PROJECT_GROUPS[number];

export const TARGET_PLATFORM_IDS = [
  "android", "ios", "android-tablet", "ipados", "windows", "macos", "harmonyos", "custom",
] as const;

export type TargetPlatformId = typeof TARGET_PLATFORM_IDS[number];

export const PLATFORM_DEFINITIONS = [
  { id: "ios", label: "iOS", kind: "app" },
  { id: "ipados", label: "iPadOS", kind: "app" },
  { id: "android", label: "Android", kind: "app" },
  { id: "android-tablet", label: "Android Tablet", kind: "app" },
  { id: "macos", label: "macOS", kind: "pc" },
  { id: "windows", label: "Windows", kind: "pc" },
  { id: "harmonyos", label: "HarmonyOS", kind: "app" },
  { id: "custom", label: "自定义", kind: "app" },
] as const;

export const PLATFORM_ORDER = PLATFORM_DEFINITIONS
  .filter(platform => platform.id !== "custom")
  .map(platform => platform.id);

export const PROJECT_GROUP_ALIASES: Readonly<Record<string, TestProjectGroup>> = {
  "Neewer Control Center": "Neewer Control Center (NCC)",
  NCC: "Neewer Control Center (NCC)",
  Teleprompter: "Neewer Teleprompter",
  BF07: "Neewer Home",
};

export function canonicalProjectGroup(value: string): string {
  const name = value.trim();
  return PROJECT_GROUP_ALIASES[name] ?? name;
}

export function platformLabel(value: string): string {
  return PLATFORM_DEFINITIONS.find(platform => platform.id === value)?.label ?? value;
}

export const MANAGEMENT_UI_CONFIG = {
  projectGroups: TEST_PROJECT_GROUPS,
  platforms: PLATFORM_DEFINITIONS.map(({ id, label, kind }) => ({ id, label, kind })),
  platformOrder: PLATFORM_ORDER,
  platformLabels: Object.fromEntries(PLATFORM_DEFINITIONS.map(platform => [platform.id, platform.label])),
  projectAliases: PROJECT_GROUP_ALIASES,
} as const;
