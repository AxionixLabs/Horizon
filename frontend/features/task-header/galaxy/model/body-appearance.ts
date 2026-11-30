import type { BusinessId, RGB } from "./types.js";
export interface BodyAppearance {
  readonly id: string;
  readonly material: "frost" | "ocean" | "basalt" | "metal" | "copper" | "opal" | "ivory";
  readonly light: string; readonly dark: string; readonly atmosphere: RGB;
  readonly rim: number; readonly seed: number;
}
const materials: readonly BodyAppearance[] = [
  { id:"frost", material:"frost", light:"#a4cddd", dark:"#152f43", atmosphere:[135,211,247], rim:.62, seed:19 },
  { id:"ocean", material:"ocean", light:"#5b93ae", dark:"#102b43", atmosphere:[105,176,222], rim:.48, seed:31 },
  { id:"basalt", material:"basalt", light:"#776c63", dark:"#1a2025", atmosphere:[191,167,130], rim:.22, seed:47 },
  { id:"metal", material:"metal", light:"#a9becb", dark:"#233645", atmosphere:[190,222,240], rim:.33, seed:71 },
  { id:"copper", material:"copper", light:"#bc986e", dark:"#322923", atmosphere:[228,176,111], rim:.35, seed:89 },
  { id:"opal", material:"opal", light:"#a7bba7", dark:"#233c3c", atmosphere:[161,221,198], rim:.65, seed:107 },
  { id:"ivory", material:"ivory", light:"#d2ccaa", dark:"#35414c", atmosphere:[210,221,213], rim:.48, seed:131 },
];
const order: Partial<Record<BusinessId,readonly number[]>> = { app:[0,1,2,3,4,5,6], web:[4,6,2,3], productivity:[5,6,4,1,2,0] };
export function bodyAppearance(business: BusinessId, slot: number) {
  const indices = order[business] ?? order.app!; return materials[indices[slot%indices.length]!]!;
}
