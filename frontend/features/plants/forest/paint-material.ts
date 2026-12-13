import type { ForestEnvironment } from "./environment.js";

/** 固定三层 2:1 原创透明素材；不随设备与天气新增图像请求。 */
export const PAINT_SIZE = { width: 1000, height: 500 } as const;
export const PAINT_LAYERS = ["distant", "woodland", "understory"] as const;
export type PaintLayer = typeof PAINT_LAYERS[number];
export const PAINT_BYTE_BUDGET = 1_200_000;
const round = (value: number) => Math.round(value * 1000) / 1000;
export function paintMaterial(e: ForestEnvironment, layer: PaintLayer) {
  const distance = layer === "distant" ? 1 : layer === "woodland" ? .35 : 0;
  const brightness = round(.83 + e.daylight * .38 + e.direct * .08 + distance * e.fog * .08);
  const saturation = round(.98 + e.direct * .16 - e.fog * (.18 + distance * .18));
  const hue = round(e.paintHue * (.38 + e.daylight * .62));
  const opacity = round(1 - distance * e.fog * .27);
  return { brightness, saturation, hue, opacity, filter: "brightness(" + brightness + ") saturate(" + saturation + ") hue-rotate(" + hue + "deg)" };
}
