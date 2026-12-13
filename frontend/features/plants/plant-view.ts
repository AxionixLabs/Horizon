import type { CareDue } from "../../../src/plants/care-calendar.js";
import type { Plant, ScheduledCareKind } from "../../../src/plants/types.js";
import { PLANTING_SITES } from "./forest/composition.js";
export type PlantView = Plant & { due: Record<ScheduledCareKind, CareDue | null> };
export interface PlantSnapshot { today: string; plants: PlantView[] }
export const careLabels = { water: "浇水", fertilize: "施肥", prune: "修剪", repot: "换盆" } as const;
export const formLabels = { broadleaf: "宽叶", fern: "蕨类", flower: "花卉", succulent: "多肉", other: "其他" } as const;
export function groveIds(plants: readonly PlantView[]) {
  return [...new Set(["main", ...plants.map(p => p.location.groveId)])].sort((a,b) => a === b ? 0 : a === "main" ? -1 : b === "main" ? 1 : a.localeCompare(b));
}
export function plantsInGrove(plants: readonly PlantView[], groveId: string) {
  return PLANTING_SITES.flatMap(site => {
    const plant = plants.find(p => !p.archivedAt && p.location.groveId === groveId && p.location.siteId === site.id);
    return plant ? [{ plant, site }] : [];
  });
}
export function needsCare(plant: PlantView) {
  return Object.values(plant.due).some(due => due && due.daysRemaining <= 0);
}

/** 只用于决定重新读取服务端日历的时机；业务日期仍取服务端 snapshot.today。 */
export function shenzhenDayKey(ms:number):string { return new Date(ms+8*3600_000).toISOString().slice(0,10); }
