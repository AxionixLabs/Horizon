import type { ForestEnvironment } from "./environment.js";

/** 05-J 仅为原画的空间光学试验，不是独立重绘的昼夜/晴雨素材。 */
const round=(n:number)=>Math.round(n*10000)/10000;
export function illustrationLighting(e:ForestEnvironment){
  const night=1-e.daylight;
  const cloudLoss=e.daylight-e.direct;
  return {
    exposure:round(.56+.40*e.daylight+.10*e.direct),
    saturation:round(.88+.10*e.daylight-.12*e.fog),
    canopyShade:round(.12+.42*night+.12*cloudLoss),
    openingShade:round(.06+.25*night+.18*cloudLoss),
    warmLight:round(.17*e.direct+.28*e.warmGlow),
    warmX:round(.55+.42*(e.lightX-.5)*Math.max(0,Math.cos(e.elevation*Math.PI/180))),
    airOpacity:round(.08+.34*e.fog+.07*cloudLoss),
    groundOpacity:round(.04+.07*e.daylight+.04*e.fog),
    groundHue:round(e.paintHue),
    wetOpacity:round(.14*e.wetness),
    firefly:e.firefly,
    rain:e.rain,
  };
}
