import { FOREST_VIEW } from "./composition.js";

/** 固定、有限的景深粒子预算；不随视口面积、帧率或天气增长。 */
export const FIREFLY_BUDGET = 44;
export const seeded = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
export type FireflyDepth = "far" | "near";
export function buildFireflies() {
  return Array.from({ length: FIREFLY_BUDGET }, (_, i) => {
    const depth: FireflyDepth = i < 28 ? "far" : "near";
    const near = depth === "near";
    return {
      id: i, depth, x: 24 + seeded(i + 200) * (FOREST_VIEW.width - 48),
      y: (near ? 315 : 76) + seeded(i + 300) * (near ? 230 : 344),
      radius: (near ? 1.1 : .48) + seeded(i + 400) * (near ? 1.15 : .64),
      delay: -seeded(i + 500) * 7, duration: 6 + seeded(i + 600) * 5,
      driftX: (seeded(i + 1000) - .5) * (near ? 20 : 8),
      driftY: -2 - seeded(i + 1100) * (near ? 12 : 4),
      strength: (near ? .66 : .36) + seeded(i + 1200) * (near ? .34 : .29),
    };
  });
}
export const FIREFLIES = buildFireflies();
