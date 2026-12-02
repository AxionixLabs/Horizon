export const PROJECT_BUSINESSES = [
  { id: "app", label: "App" },
  { id: "web", label: "Web" },
  { id: "productivity", label: "效能平台" },
] as const;

export type ProjectBusiness = typeof PROJECT_BUSINESSES[number]["id"];

export const MAX_SYSTEM_PLANETS = 10;
/** Built-in routes reserve inner orbits without creating editable task projects. */
export const MODULE_PLANET_SLOTS = [
  { moduleId: "overtime", title: "加班清单", business: "web", radius: .38 },
  { moduleId: "assets", title: "资产管理", business: "productivity", radius: .38 },
  { moduleId: "plants", title: "植间来信", business: "productivity", radius: .5 },
] as const;
const moduleCount = (business: ProjectBusiness) => MODULE_PLANET_SLOTS.filter(slot => slot.business === business).length;
export const BUSINESS_MODULE_PLANETS: Record<ProjectBusiness, number> = {
  app: moduleCount("app"), web: moduleCount("web"), productivity: moduleCount("productivity"),
};

export function projectCapacity(business: ProjectBusiness): number {
  return MAX_SYSTEM_PLANETS - BUSINESS_MODULE_PLANETS[business];
}

export function projectCapacityError(projects: readonly { business: ProjectBusiness }[], business: ProjectBusiness, additions = 1): string | undefined {
  if (additions <= 0 || projects.filter(project => project.business === business).length + additions <= projectCapacity(business)) return undefined;
  const label = PROJECT_BUSINESSES.find(item => item.id === business)!.label;
  const modules = MODULE_PLANET_SLOTS.filter(slot => slot.business === business).map(slot => slot.title);
  const reserved = modules.length ? `（含${modules.join("和")}，最多 ${projectCapacity(business)} 个项目）` : "";
  return `${label} 星系最多 ${MAX_SYSTEM_PLANETS} 颗行星${reserved}，请先移出或删除项目后再新增。`;
}

export function isProjectBusiness(value: unknown): value is ProjectBusiness {
  return PROJECT_BUSINESSES.some(business => business.id === value);
}
