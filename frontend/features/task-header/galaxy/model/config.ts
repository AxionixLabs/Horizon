import type { BusinessId, RGB } from "./types.js";

interface SystemStyle {
  color: RGB; radius: number; tilt: number; flatten: number; perspective: number; stellarMass: number;
  slots: readonly (readonly [number, number])[];
}
/** Visual presets, independent of project IDs, labels and task data. */
export const SYSTEM_STYLES: Record<BusinessId, SystemStyle> = {
  app: { color: [154, 207, 239], radius: 170, tilt: -.34, flatten: .25, perspective: .30, stellarMass: 1.44,
    slots: [[2.68, .92], [4.17, 1.20], [5.10, .78], [.15, 1.34], [1.5, .64], [3.38, 1.06], [5.80, .50]] },
  web: { color: [232, 164, 100], radius: 148, tilt: .18, flatten: .55, perspective: .25, stellarMass: .81,
    slots: [[2.5, 1.06], [4.88, .77], [.55, 1.33], [3.7, .5]] },
  ai: { color: [156, 211, 195], radius: 98, tilt: -.52, flatten: .27, perspective: .08, stellarMass: 1.17,
    slots: [[.35, 1.24]] },
  productivity: { color: [139, 189, 161], radius: 142, tilt: -.95, flatten: .55, perspective: .27, stellarMass: 1.08,
    slots: [[2.9, .64], [5.25, .92], [.9, 1.20], [3.75, .78], [5.75, 1.06], [1.75, 1.34]] },
  // Nonempty host categories are never silently dropped. The standard demo has three systems.
  community: { color: [148, 185, 179], radius: 104, tilt: -.15, flatten: .30, perspective: .1, stellarMass: .64,
    slots: [[2.5, .8], [.2, 1.1], [4.6, 1.3]] },
};
/** Distance controls scale, overlap and parallax independently of project count. */
export const SYSTEM_COMPOSITION: Record<BusinessId, {
  depth: number; alpha: number; parallax: number;
  desktop: readonly [number, number]; mobile: readonly [number, number, number];
}> = {
  app: { depth: 1, alpha: 1, parallax: 1.65, desktop: [.25, .60], mobile: [.43, .48, .62] },
  productivity: { depth: 1.35, alpha: .94, parallax: .85, desktop: [.78, .62], mobile: [.62, .80, .48] },
  web: { depth: 1.65, alpha: .90, parallax: .46, desktop: [.59, .25], mobile: [.64, .16, .36] },
  ai: { depth: 2.8, alpha: .7, parallax: .22, desktop: [.84, .17], mobile: [.20, .16, .27] },
  community: { depth: 3.2, alpha: .66, parallax: .15, desktop: [.12, .20], mobile: [.23, .30, .24] },
};
/** Extra projects receive separate outer orbits, preserving existing slots. */
export const OUTER_ORBIT_GAP = .14;
/** Increase the body, not its orbit: preserve depth and inner-to-outer size ordering. */
export const PLANET_SCALE = 1.6;
/** Fixed envelope avoids changing framing when a pending-signature signal changes. */
export const PLANET_EFFECT_EXTENT = 2.55;
export const PERFORMANCE = { maxPixels: 2_400_000, maxDpr: 1.5, maxEffectPrimitives: 48 } as const;
export const MODULE_PLANETS = [
  { moduleId: "assets", material: "mineral", angle: 2.65, radius: .38, size: 3, spinPeriod: 130, color: "#bca780" },
  { moduleId: "plants", material: "verdant", angle: 5.65, radius: .50, size: 5, spinPeriod: 95, color: "#699e89" },
] as const;
export const PALETTE = ["#6c9ecb", "#79aebf", "#b8ada0", "#5c8da9", "#9aa8bd", "#88a595", "#9a9caa", "#bba78e", "#94a6b0", "#b7ae95"] as const;
