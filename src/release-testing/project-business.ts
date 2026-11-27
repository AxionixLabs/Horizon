export const PROJECT_BUSINESSES = [
  { id: "app", label: "App" },
  { id: "web", label: "Web" },
  { id: "ai", label: "AI" },
  { id: "productivity", label: "效能平台" },
  { id: "community", label: "家园" },
] as const;

export type ProjectBusiness = typeof PROJECT_BUSINESSES[number]["id"];

export function isProjectBusiness(value: unknown): value is ProjectBusiness {
  return PROJECT_BUSINESSES.some(business => business.id === value);
}
