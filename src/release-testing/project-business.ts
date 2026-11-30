export const PROJECT_BUSINESSES = [
  { id: "app", label: "App" },
  { id: "web", label: "Web" },
  { id: "productivity", label: "效能平台" },
] as const;

export type ProjectBusiness = typeof PROJECT_BUSINESSES[number]["id"];

export const MAX_SYSTEM_PLANETS = 10;
/** Productivity reserves two planets for the registered plants and assets modules. */
export const BUSINESS_MODULE_PLANETS: Record<ProjectBusiness, number> = { app: 0, web: 0, productivity: 2 };

export function projectCapacity(business: ProjectBusiness): number {
  return MAX_SYSTEM_PLANETS - BUSINESS_MODULE_PLANETS[business];
}

export function projectCapacityError(projects: readonly { business: ProjectBusiness }[], business: ProjectBusiness, additions = 1): string | undefined {
  if (additions <= 0 || projects.filter(project => project.business === business).length + additions <= projectCapacity(business)) return undefined;
  const label = PROJECT_BUSINESSES.find(item => item.id === business)!.label;
  return `${label} 星系最多 ${MAX_SYSTEM_PLANETS} 颗行星${business === "productivity" ? "（含植间来信和资产管理，最多 8 个项目）" : ""}，请先移出或删除项目后再新增。`;
}

export function isProjectBusiness(value: unknown): value is ProjectBusiness {
  return PROJECT_BUSINESSES.some(business => business.id === value);
}
