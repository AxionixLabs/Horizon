let plantsPage: typeof import("../features/plants/PlantsPage.js").PlantsPage | undefined;
let assetsPage: typeof import("../features/assets/AssetsPage.js").AssetsPage | undefined;
/** Prepared routes can render synchronously, avoiding a one-frame Suspense fallback. */
export function preparedModulePage(id: "plants"): typeof plantsPage;
export function preparedModulePage(id: "assets"): typeof assetsPage;
export function preparedModulePage(id: "plants" | "assets") {
  return id === "plants" ? plantsPage : assetsPage;
}
export const loadPlantsPage = async () => {
  const module = await import("../features/plants/PlantsPage.js");
  plantsPage = module.PlantsPage; return module;
};
export const loadAssetsPage = async () => {
  const module = await import("../features/assets/AssetsPage.js");
  assetsPage = module.AssetsPage; return module;
};

export async function prepareModulePage(id: string): Promise<void> {
  if (id === "plants") await loadPlantsPage();
  else if (id === "assets") await loadAssetsPage();
}
