import type { ForestEnvironment } from "./environment.js";
import { materialHarmony } from "./material-harmony.js";
import { atmosphericPerspective } from "./atmospheric-perspective.js";
type AirClimate=Pick<ForestEnvironment,"daylight"|"direct"|"fog"|"rain"|"warmGlow"|"lightX">;
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
/** 统一空气光学预算。雾越浓，远景散射越强；直射光束不在夜间出现。 */
export function canopyAirOptics(e:AirClimate){
  const day=clamp(e.daylight),direct=Math.min(day,clamp(e.direct)),fog=clamp(e.fog),rain=clamp(e.rain);
  const warm=Math.min(day,clamp(e.warmGlow));
  const beam=(direct*.48+warm*.10)*(1-rain*.65)*(1-fog*.35);
  const perspective=atmosphericPerspective(e),harmony=materialHarmony(e);
  return {
    beam:beam*harmony.beamScale,dapple:direct*.20*(1-rain*.8)*(1-fog*.5)*harmony.dappleScale,
    farAir:perspective.farAir+rain*.04,
    nearAir:perspective.nearAir+rain*.025,
    farMotes:(.16+.46*direct+.09*day)*(1-rain*.72)*(1-fog*.30),
    nearMotes:(.18+.28*day+.13*direct)*(1-rain*.65),
    beamAngle:-29+(clamp(e.lightX)-.5)*14,
  };
}
