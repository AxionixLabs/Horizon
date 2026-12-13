/** 领域位置标识与森林投影共享，不依赖浏览器或渲染几何。 */
export const PLANTING_SITE_IDS = ["fern-bank", "morning-bank", "light-bank", "moss-bank", "near-left", "near-right"] as const;
export type PlantingSiteId = typeof PLANTING_SITE_IDS[number];
export interface PlantLocation { groveId: string; siteId: PlantingSiteId }
export function isPlantingSiteId(value: unknown): value is PlantingSiteId {
  return typeof value === "string" && (PLANTING_SITE_IDS as readonly string[]).includes(value);
}
