import { modules, resolvePage } from "./modules.js";

export function moduleEntries(permissions: readonly string[]) {
  return modules.map(module => ({ id: module.id, title: module.title, available: !module.permission || permissions.includes(module.permission) }));
}

/** Only registered, permitted modules may resolve a destination. Remembered paths
 * are local hashes belonging to that module, never arbitrary URLs. */
export function moduleDestination(id: string, permissions: readonly string[], paths: Readonly<Record<string, string>> = {}): string | undefined {
  const module = modules.find(module => module.id === id);
  if (!module || (module.permission && !permissions.includes(module.permission))) return;
  const remembered = paths[id];
  return remembered?.startsWith("#") && (module.page !== "home" || remembered === "#home") && resolvePage({ hash: remembered, search: "" }) === module.page ? remembered : module.href;
}
