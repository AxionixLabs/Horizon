import type { DeliveryProject, ReleaseCandidate, ReleaseTestingRepository } from "./types.js";

export const BUILTIN_APPLICATION_IDS = ["plants", "assets"] as const;
export type BuiltinApplicationId = typeof BUILTIN_APPLICATION_IDS[number];
export interface BuiltinApplicationSettings { ownerId: string; projectId: string }
export const APPLICATION_NAME_MAX_LENGTH = 40;

/** Application metadata is independent of the scene that displays it. */
export interface ApplicationSettings {
  revision: number;
  projectUrls: Record<string, string>;
  projectOwnerIds: Record<string, string>;
  modules: Partial<Record<BuiltinApplicationId, BuiltinApplicationSettings>>;
  blackHoleName: string;
  supernovaName: string;
  blackHoleUrl: string;
  supernovaUrl: string;
}

export interface ApplicationRecentTask { id: string; projectId: string; title: string; updatedAt: string }
export type ApplicationSettingsChange = { revision: number } & (
  | { kind: "project"; projectId: string; ownerId: string; url: string }
  | { kind: "module"; moduleId: BuiltinApplicationId; ownerId: string; projectId: string }
  | { kind: "black-hole" | "supernova"; name: string; url: string }
);
export class ApplicationSettingsValidationError extends Error {}

export function defaultApplicationSettings(): ApplicationSettings {
  return { revision: 0, projectUrls: {}, projectOwnerIds: {}, modules: {}, blackHoleName: "AppServerX", supernovaName: "ProxyMind", blackHoleUrl: "https://api.appserverx.com/", supernovaUrl: "https://www.appserverx.com/" };
}

/** Existing saved addresses keep their values, including deliberately empty URLs.
 * Missing metadata receives defaults on read, without DDL or startup backfill. */
export function storedApplicationSettings(value?: ApplicationSettings): ApplicationSettings {
  const defaults = defaultApplicationSettings();
  return value ? { ...defaults, ...value, projectOwnerIds: value.projectOwnerIds ?? {}, modules: value.modules ?? {},
    blackHoleName: value.blackHoleName ?? defaults.blackHoleName, supernovaName: value.supernovaName ?? defaults.supernovaName } : defaults;
}

function applicationName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > APPLICATION_NAME_MAX_LENGTH || /[\u0000-\u001f\u007f\u2028\u2029]/u.test(value)) {
    throw new ApplicationSettingsValidationError(`显示名称须为单行文字，填写 1–${APPLICATION_NAME_MAX_LENGTH} 字`);
  }
  return value.trim();
}

export function applicationUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new ApplicationSettingsValidationError("访问地址须为文字，最多 2048 字");
  const text = value.trim();
  if (!text) return "";
  let url: URL;
  try { url = new URL(text); } catch { throw new ApplicationSettingsValidationError("请填写完整的 http:// 或 https:// 地址"); }
  if (!/^https?:\/\//i.test(text) || !["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || /[\s\\]/u.test(text)) {
    throw new ApplicationSettingsValidationError("访问地址仅支持不含账号密码的 HTTP 或 HTTPS 链接");
  }
  return text;
}

export async function configuredApplicationSettings(repository: ReleaseTestingRepository, projects: DeliveryProject[], initialUrls: Readonly<Record<string, string>> = {}): Promise<ApplicationSettings> {
  const current = await repository.getApplicationSettings();
  if (!projects.some(project => project.business === "productivity" && !Object.hasOwn(current.projectUrls, project.id))) return current;
  return repository.withProjectCatalogLock(async locked => {
    const settings = await locked.getApplicationSettings();
    let changed = false;
    for (const project of await locked.listProjects()) {
      if (project.business !== "productivity" || Object.hasOwn(settings.projectUrls, project.id)) continue;
      const key = project.name.trim().toLowerCase();
      settings.projectUrls[project.id] = Object.hasOwn(initialUrls, key) ? initialUrls[key]! : "";
      changed = true;
    }
    if (changed) { settings.revision++; await locked.saveApplicationSettings(settings); }
    return settings;
  });
}

export async function updateApplicationSettings(repository: ReleaseTestingRepository, input: unknown): Promise<ApplicationSettings> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ApplicationSettingsValidationError("应用配置无效");
  const value = input as Record<string, unknown>;
  const project = value.kind === "project", module = value.kind === "module";
  const keys = project ? ["revision", "kind", "url", "projectId", "ownerId"] : module ? ["revision", "kind", "moduleId", "projectId", "ownerId"] : ["revision", "kind", "name", "url"];
  if (!["project", "module", "black-hole", "supernova"].includes(String(value.kind)) || Object.keys(value).some(key => !keys.includes(key))) throw new ApplicationSettingsValidationError("应用配置包含不支持的字段");
  if (!Number.isSafeInteger(value.revision) || Number(value.revision) < 0) throw new ApplicationSettingsValidationError("请刷新后重新保存应用配置");
  if ((project || module) && (typeof value.projectId !== "string" || (project && !value.projectId) || typeof value.ownerId !== "string" || value.ownerId.length > 160)) throw new ApplicationSettingsValidationError("项目或负责人无效");
  if (module && !BUILTIN_APPLICATION_IDS.some(id => id === value.moduleId)) throw new ApplicationSettingsValidationError("内置应用无效");
  const url = module ? "" : applicationUrl(value.url);
  const name = project || module ? "" : applicationName(value.name);
  return repository.withProjectCatalogLock(async locked => {
    const current = await locked.getApplicationSettings();
    if (current.revision !== value.revision) throw new ApplicationSettingsValidationError("应用配置已变化，请重新读取后再编辑");
    if (project || module) {
      const projectId = value.projectId as string, ownerId = (value.ownerId as string).trim();
      if (projectId && !(await locked.listProjects()).some(item => item.id === projectId && item.business === "productivity")) throw new ApplicationSettingsValidationError("效能项目已移除或分类已变化，请重新读取");
      if (ownerId && !(await locked.listPersonnel()).some(person => person.id === ownerId && person.enabled)) throw new ApplicationSettingsValidationError("负责人已停用或移除，请重新选择");
      if (module) current.modules[value.moduleId as BuiltinApplicationId] = { ownerId, projectId };
      else { current.projectUrls[projectId] = url; current.projectOwnerIds[projectId] = ownerId; }
    } else if (value.kind === "black-hole") { current.blackHoleUrl = url; current.blackHoleName = name; }
    else { current.supernovaUrl = url; current.supernovaName = name; }
    current.revision++;
    await locked.saveApplicationSettings(current);
    return current;
  });
}

/** Display only: no task bodies, attachments or invented accomplishments. */
export function recentApplicationTasks(tasks: readonly ReleaseCandidate[], projectIds: readonly string[]): ApplicationRecentTask[] {
  const ids = new Set(projectIds), latest = new Map<string, ApplicationRecentTask>();
  for (const task of tasks) {
    if (!ids.has(task.projectId) || task.archivedAt) continue;
    const previous = latest.get(task.projectId);
    if (previous && (previous.updatedAt > task.updatedAt || (previous.updatedAt === task.updatedAt && previous.id <= task.id))) continue;
    latest.set(task.projectId, { id: task.id, projectId: task.projectId, title: task.title, updatedAt: task.updatedAt });
  }
  return [...latest.values()];
}
