import type { BusinessId, RGB } from "./types.js";
import { MODULE_PLANET_SLOTS } from "../../contracts.js";

interface SystemStyle {
  color: RGB; radius: number; tilt: number; flatten: number; perspective: number; stellarMass: number;
}
/** Visual presets, independent of project IDs, labels and task data. */
export const SYSTEM_STYLES: Record<BusinessId, SystemStyle> = {
  app: { color: [154, 207, 239], radius: 170, tilt: -.34, flatten: .25, perspective: .30, stellarMass: 1.44 },
  web: { color: [232, 164, 100], radius: 148, tilt: .18, flatten: .55, perspective: .25, stellarMass: .81 },
  productivity: { color: [139, 189, 161], radius: 142, tilt: -.95, flatten: .55, perspective: .27, stellarMass: 1.08 },
};
/** Distance controls scale, overlap and parallax independently of project count. */
export const SYSTEM_COMPOSITION: Record<BusinessId, {
  depth: number; alpha: number; parallax: number;
  desktop: readonly [number, number]; mobile: readonly [number, number, number];
}> = {
  app: { depth: 1, alpha: 1, parallax: 1.65, desktop: [.25, .60], mobile: [.43, .48, .62] },
  productivity: { depth: 1.35, alpha: .94, parallax: .85, desktop: [.78, .62], mobile: [.62, .80, .48] },
  web: { depth: 1.65, alpha: .90, parallax: .46, desktop: [.59, .25], mobile: [.64, .16, .36] },
};
/** Increase the body, not its orbit: preserve depth and inner-to-outer size ordering. */
export const PLANET_SCALE = 1.6;
/** Fixed envelope avoids changing framing when a stage-readiness signal changes. */
export const PLANET_EFFECT_EXTENT = 2.55;
export const PERFORMANCE = { maxPixels: 2_400_000, maxDpr: 1.5, maxEffectPrimitives: 48 } as const;
const MODULE_STYLES = {
  overtime: { material: "barren", texture: 0, angle: .25, size: 2.5, spinPeriod: 115, color: "#998774" },
  assets: { material: "mineral", texture: 0, angle: 2.65, size: 3, spinPeriod: 130, color: "#bca780" },
  plants: { material: "verdant", texture: 0, angle: 5.65, size: 5, spinPeriod: 95, color: "#699e89" },
} as const;
export const MODULE_PLANETS = MODULE_PLANET_SLOTS.map(slot => ({ ...slot, ...MODULE_STYLES[slot.moduleId] }));
