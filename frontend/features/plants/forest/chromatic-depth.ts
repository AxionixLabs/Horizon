import type { ForestEnvironment } from "./environment.js";
import { materialHarmony } from "./material-harmony.js";
import { atmosphericPerspective } from "./atmospheric-perspective.js";

type Climate=Pick<ForestEnvironment,"daylight"|"direct"|"fog"|"warmGlow"|"lightX"|"near"|"middle"|"air"|"opening"|"light">;
export interface DepthStop {offset:number;color:string;opacity:number}
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const stop=(offset:number,color:string,opacity:number):DepthStop=>({offset,color,opacity:clamp(opacity)});
/** 四个现有合成层的色彩预算；原画仍承担真实细节，色场是二维艺术近似。 */
export function chromaticDepth(e:Climate){
  const day=clamp(e.daylight),sun=Math.min(day,clamp(e.direct)),fog=clamp(e.fog),warm=clamp(e.warmGlow);
  const night=1-day,cloud=day-sun;
  const shade=.09+.32*night+.08*cloud;
  const harmony=materialHarmony(e),warmth=(.105*sun+.20*warm)*(1-.55*fog)*harmony.warmthScale;
  const perspective=atmosphericPerspective(e),haze=perspective.veil*harmony.veilScale;
  return {
    shade:{cx:.54,cy:.43,r:.76,stops:[stop(0,e.middle,shade*.17),stop(.48,e.middle,shade*.32),stop(.76,e.near,shade*.73),stop(1,e.near,shade)]},
    warm:{cx:.55+.20*(clamp(e.lightX)-.5),cy:.28,r:.42,stops:[stop(0,e.light,warmth),stop(.38,"#f0c1a5",warmth*.57),stop(.72,"#cdaeb1",warmth*.15),stop(1,"#cdaeb1",0)]},
    air:{cx:perspective.cx,cy:perspective.cy,r:perspective.r,scaleY:perspective.scaleY,stops:[stop(0,e.opening,haze*.8),stop(.30,e.air,haze),stop(.67,e.air,haze*.25),stop(1,e.air,0)]},
    ground:{stops:[stop(0,e.near,0),stop(.55,e.near,0),stop(.78,e.middle,.025+.02*night),stop(1,e.near,.09+.045*night+.025*fog)]},
  };
}
function opacityAt(stops:readonly DepthStop[],t:number){
  const x=clamp(t);
  if(x===0)return stops[0]!.opacity;
  if(x===1)return stops.at(-1)!.opacity;
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1]!,b=stops[i]!;
    if(x<=b.offset)return a.opacity+(b.opacity-a.opacity)*(x-a.offset)/(b.offset-a.offset);
  }
  return stops.at(-1)!.opacity;
}
/** 与 SVG objectBoundingBox 径向渐变的归一化投影一致；仅用于验收合成预算。 */
export function sampleChromaticDepth(model:ReturnType<typeof chromaticDepth>,x:number,y:number){
  const radial=(layer:typeof model.shade&{scaleY?:number})=>opacityAt(layer.stops,Math.hypot(x-layer.cx,(y-layer.cy)/(layer.scaleY??1))/layer.r);
  const shade=radial(model.shade),warm=radial(model.warm),air=radial(model.air),ground=opacityAt(model.ground.stops,y);
  return {shade,warm,air,ground,coverage:1-(1-shade)*(1-warm)*(1-air)*(1-ground)};
}
