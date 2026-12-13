import type { PlantingSiteId } from "../../../../src/plants/location.js";
export type { PlantingSiteId } from "../../../../src/plants/location.js";

/** 统一场景坐标；植物层和环境层必须使用同一投影。 */
export const FOREST_VIEW = { width: 1200, height: 600 } as const;

/** 单个林间空间的自然种植位置，不表示已有植物或全局数量上限。
 * 持久化的植株位置由业务层决定；背景不得重新分配已有位置。
 */
export const PLANTING_SITES = [
  { id: "fern-bank", x: 278, y: 462, rx: 67, ry: 17 },
  { id: "morning-bank", x: 462, y: 399, rx: 53, ry: 13 },
  { id: "light-bank", x: 765, y: 412, rx: 57, ry: 14 },
  { id: "moss-bank", x: 949, y: 465, rx: 66, ry: 17 },
  { id: "near-left", x: 423, y: 535, rx: 81, ry: 20 },
  { id: "near-right", x: 810, y: 542, rx: 83, ry: 20 },
] as const satisfies readonly { id: PlantingSiteId; x: number; y: number; rx: number; ry: number }[];
