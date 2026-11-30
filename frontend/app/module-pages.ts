import type { ComponentType } from "react";

const prepared = new Map<string, ComponentType>();
/** Prepared routes can render synchronously, avoiding a one-frame Suspense fallback. */
export const preparedModulePage = (id: string) => prepared.get(id);
export const loadPlantsPage = async () => {
  const module = await import("../features/plants/PlantsPage.js");
  prepared.set("plants", module.PlantsPage); return module;
};
export const loadAssetsPage = async () => {
  const module = await import("../features/assets/AssetsPage.js");
  prepared.set("assets", module.AssetsPage); return module;
};

export async function prepareModulePage(id: string): Promise<void> {
  if (id === "plants") await loadPlantsPage();
  else if (id === "assets") await loadAssetsPage();
}
