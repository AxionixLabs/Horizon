import type { DeliveryProject, ReleaseCandidate, ReleaseTestingRepository } from "./types.js";

/** Application metadata is independent of the scene that displays it. */
export interface ApplicationSettings {
  revision: number;
  projectUrls: Record<string, string>;
  projectOwnerIds: Record<string, string>;
  blackHoleUrl: string;
  supernovaUrl: string;
}

export interface ApplicationRecentTask { id: string; projectId: string; title: string; updatedAt: string }
export type ApplicationSettingsChange = { revision: number; url: string } & (
  | { kind: "project"; projectId: string; ownerId: string }
  | { kind: "black-hole" | "supernova" }
);
export class ApplicationSettingsValidationError extends Error {}

export function defaultApplicationSettings(): ApplicationSettings {
  return { revision: 0, projectUrls: {}, projectOwnerIds: {}, blackHoleUrl: "https://api.appserverx.com/", supernovaUrl: "https://www.appserverx.com/" };
}

/** Existing saved addresses keep their values, including deliberately empty URLs.
 * The additional owner map needs no database DDL or startup backfill. */
export function storedApplicationSettings(value?: ApplicationSettings): ApplicationSettings {
  return value ? { ...value, projectOwnerIds: value.projectOwnerIds ?? {} } : defaultApplicationSettings();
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
  const project = value.kind === "project";
  const keys = project ? ["revision", "kind", "url", "projectId", "ownerId"] : ["revision", "kind", "url"];
  if (!["project", "black-hole", "supernova"].includes(String(value.kind)) || Object.keys(value).some(key => !keys.includes(key))) throw new ApplicationSettingsValidationError("应用配置包含不支持的字段");
  if (!Number.isSafeInteger(value.revision) || Number(value.revision) < 0) throw new ApplicationSettingsValidationError("请刷新后重新保存应用配置");
  if (project && (typeof value.projectId !== "string" || !value.projectId || typeof value.ownerId !== "string" || value.ownerId.length > 160)) throw new ApplicationSettingsValidationError("项目或负责人无效");
  const url = applicationUrl(value.url);
  return repository.withProjectCatalogLock(async locked => {
    const current = await locked.getApplicationSettings();
    if (current.revision !== value.revision) throw new ApplicationSettingsValidationError("应用配置已变化，请重新读取后再编辑");
    if (project) {
      const projectId = value.projectId as string, ownerId = (value.ownerId as string).trim();
      if (!(await locked.listProjects()).some(item => item.id === projectId && item.business === "productivity")) throw new ApplicationSettingsValidationError("效能项目已移除或分类已变化，请重新读取");
      if (ownerId && !(await locked.listPersonnel()).some(person => person.id === ownerId && person.enabled)) throw new ApplicationSettingsValidationError("负责人已停用或移除，请重新选择");
      current.projectUrls[projectId] = url;
      current.projectOwnerIds[projectId] = ownerId;
    } else if (value.kind === "black-hole") current.blackHoleUrl = url;
    else current.supernovaUrl = url;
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
