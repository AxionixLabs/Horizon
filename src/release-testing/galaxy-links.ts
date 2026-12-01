import type { DeliveryProject, ReleaseTestingRepository } from "./types.js";

export interface GalaxyLinks {
  revision: number;
  projectUrls: Record<string, string>;
  blackHoleUrl: string;
  supernovaUrl: string;
}

export class GalaxyLinksValidationError extends Error {}

export function defaultGalaxyLinks(): GalaxyLinks {
  return { revision: 0, projectUrls: {}, blackHoleUrl: "https://api.appserverx.com/", supernovaUrl: "https://www.appserverx.com/" };
}

/** Empty values deliberately disable a link; never restore them from defaults. */
export function galaxyLinkUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new GalaxyLinksValidationError("跳转地址须为文字，最多 2048 字");
  const text = value.trim();
  if (!text) return "";
  let url: URL;
  try { url = new URL(text); } catch { throw new GalaxyLinksValidationError("请填写完整的 http:// 或 https:// 地址"); }
  if (!/^https?:\/\//i.test(text) || !["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || /[\s\\]/u.test(text)) {
    throw new GalaxyLinksValidationError("跳转地址仅支持不含账号密码的 HTTP 或 HTTPS 链接");
  }
  return text;
}

function initialize(links: GalaxyLinks, projects: DeliveryProject[], initialUrls: Readonly<Record<string, string>>): boolean {
  let changed = false;
  for (const project of projects) {
    if (project.business !== "productivity" || Object.hasOwn(links.projectUrls, project.id)) continue;
    links.projectUrls[project.id] = Object.hasOwn(initialUrls, project.name.trim().toLowerCase()) ? initialUrls[project.name.trim().toLowerCase()]! : "";
    changed = true;
  }
  return changed;
}

export async function configuredGalaxyLinks(repository: ReleaseTestingRepository, projects: DeliveryProject[], initialUrls: Readonly<Record<string, string>> = {}): Promise<GalaxyLinks> {
  const current = await repository.getGalaxyLinks();
  if (!projects.some(project => project.business === "productivity" && !Object.hasOwn(current.projectUrls, project.id))) return current;
  return repository.withProjectCatalogLock(async locked => {
    const links = await locked.getGalaxyLinks();
    if (initialize(links, await locked.listProjects(), initialUrls)) { links.revision++; await locked.saveGalaxyLinks(links); }
    return links;
  });
}

export async function updateGalaxyLinks(repository: ReleaseTestingRepository, input: unknown): Promise<GalaxyLinks> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new GalaxyLinksValidationError("星图跳转配置无效");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !["revision", "projectUrls", "blackHoleUrl", "supernovaUrl"].includes(key))) throw new GalaxyLinksValidationError("星图跳转配置包含不支持的字段");
  if (!Number.isSafeInteger(value.revision) || !value.projectUrls || typeof value.projectUrls !== "object" || Array.isArray(value.projectUrls)) throw new GalaxyLinksValidationError("请刷新后重新保存星图跳转配置");
  const projectUrls = Object.fromEntries(Object.entries(value.projectUrls).map(([id, url]) => [id, galaxyLinkUrl(url)]));
  const blackHoleUrl = galaxyLinkUrl(value.blackHoleUrl), supernovaUrl = galaxyLinkUrl(value.supernovaUrl);
  return repository.withProjectCatalogLock(async locked => {
    const current = await locked.getGalaxyLinks(), projects = await locked.listProjects();
    if (current.revision !== value.revision) throw new GalaxyLinksValidationError("星图跳转配置已变化，请刷新后重新编辑");
    const ids = projects.filter(project => project.business === "productivity").map(project => project.id);
    if (Object.keys(projectUrls).length !== ids.length || ids.some(id => !Object.hasOwn(projectUrls, id))) throw new GalaxyLinksValidationError("效能平台项目已变化，请刷新后重新编辑");
    const next = { revision: current.revision + 1, projectUrls: { ...current.projectUrls, ...projectUrls }, blackHoleUrl, supernovaUrl };
    await locked.saveGalaxyLinks(next);
    return next;
  });
}
