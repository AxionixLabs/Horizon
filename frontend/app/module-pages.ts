let plantsPage: typeof import("../features/plants/PlantsPage.js").PlantsPage | undefined;
let assetsPage: typeof import("../features/assets/AssetsPage.js").AssetsPage | undefined;
let overtimePage: typeof import("../features/overtime/OvertimePage.js").OvertimePage | undefined;
/** Prepared routes can render synchronously, avoiding a one-frame Suspense fallback. */
export function preparedModulePage(id: "plants"): typeof plantsPage;
export function preparedModulePage(id: "assets"): typeof assetsPage;
export function preparedModulePage(id: "overtime"): typeof overtimePage;
export function preparedModulePage(id: "plants" | "assets" | "overtime") {
  return id === "plants" ? plantsPage : id === "assets" ? assetsPage : overtimePage;
}
export const loadPlantsPage = async () => {
  const module = await import("../features/plants/PlantsPage.js");
  plantsPage = module.PlantsPage; return module;
};
export const loadAssetsPage = async () => {
  const module = await import("../features/assets/AssetsPage.js");
  assetsPage = module.AssetsPage; return module;
};
export const loadOvertimePage = async () => {
  const module = await import("../features/overtime/OvertimePage.js");
  overtimePage = module.OvertimePage; return module;
};

export async function prepareModulePage(id: string): Promise<void> {
  if (id === "plants") await loadPlantsPage();
  else if (id === "assets") await loadAssetsPage();
  else if (id === "overtime") await loadOvertimePage();
}
