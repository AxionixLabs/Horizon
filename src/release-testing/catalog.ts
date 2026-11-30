export const TARGET_PLATFORM_IDS = [
  "android", "ios", "android-tablet", "ipados", "windows", "macos", "harmonyos", "chrome", "server", "ai", "custom",
] as const;

export type TargetPlatformId = typeof TARGET_PLATFORM_IDS[number];

export const TARGET_KIND_LABELS = { app: "App", pc: "PC", browser: "浏览器", server: "Server", ai: "AI" } as const;

export const PLATFORM_DEFINITIONS = [
  { id: "ios", label: "iOS", kind: "app" },
  { id: "ipados", label: "iPadOS", kind: "app" },
  { id: "android", label: "Android", kind: "app" },
  { id: "android-tablet", label: "Android Tablet", kind: "app" },
  { id: "macos", label: "macOS", kind: "pc" },
  { id: "windows", label: "Windows", kind: "pc" },
  { id: "harmonyos", label: "HarmonyOS", kind: "app" },
  { id: "chrome", label: "Chrome", kind: "browser" },
  { id: "server", label: "Server", kind: "server" },
  { id: "ai", label: "AI", kind: "ai" },
  { id: "custom", label: "自定义", kind: "app" },
] as const;

export const PLATFORM_ORDER = PLATFORM_DEFINITIONS
  .filter(platform => platform.id !== "custom")
  .map(platform => platform.id);

/** Project names come from user settings; this map is kept empty for API compatibility. */
export const PROJECT_GROUP_ALIASES: Readonly<Record<string, string>> = {};

export function canonicalProjectGroup(value: string): string {
  const name = value.trim();
  return PROJECT_GROUP_ALIASES[name] ?? name;
}

export function platformLabel(value: string): string {
  return PLATFORM_DEFINITIONS.find(platform => platform.id === value)?.label ?? value;
}

/** Follow the configured platform order, regardless of the order in which a task selected them. */
export function orderedTargetIds(ids: readonly string[], catalog: readonly { id: string }[]): string[] {
  const remaining = new Set(ids);
  const ordered: string[] = [];
  for (const target of catalog) {
    if (remaining.delete(target.id)) ordered.push(target.id);
  }
  // Retain missing IDs so callers can still detect invalid task references.
  return [...ordered, ...remaining];
}
