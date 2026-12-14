/** 颜料表面响应是艺术近似，不代表实际叶片湿度或物理 BRDF。 */
export interface LeafClimate {wetness:number;daylight:number;direct:number;lightX:number}
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const smooth=(a:number,b:number,v:number)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t);};
export const LEAF_SURFACE_LIMITS={darken:.072,sheen:.14} as const;
export function approachLeafClimate(previous:LeafClimate,target:LeafClimate,seconds:number):LeafClimate{
  const approach=(a:number,b:number,tau:number)=>a+(b-a)*(1-Math.exp(-Math.max(0,seconds)/tau));
  return {wetness:approach(previous.wetness,target.wetness,target.wetness>previous.wetness?1.4:8),
    daylight:approach(previous.daylight,target.daylight,1.15),direct:approach(previous.direct,target.direct,1.15),
    lightX:approach(previous.lightX,target.lightX,1.8)};
}
/** 每个区域每帧只计算一对系数；回摆时微光改变，远冠保持克制。 */
export function leafSurfaceCoefficients(climate:LeafClimate|undefined,region:{x:number;id:string},shift:number,blend=1){
  if(!climate)return [0,0] as const;
  const wet=clamp(climate.wetness),day=clamp(climate.daylight),direct=Math.min(day,clamp(climate.direct));
  const depth=region.id.includes("crown")?.52:1;
  const facing=clamp(.58+.30*(clamp(climate.lightX)-region.x/1200)+shift/24);
  const darken=LEAF_SURFACE_LIMITS.darken*wet*depth*clamp(blend);
  const sheen=Math.min(LEAF_SURFACE_LIMITS.sheen,depth*(.024*direct+wet*(.018+.075*day+.045*direct))*facing)*clamp(blend);
  return [darken,sheen] as const;
}
/** 绿青颜料及中高亮叶脉才响应，已有白光点与暗色不被抬亮。输入 RGB 为 [0,1]。 */
export function leafSurfaceGain(r:number,g:number,b:number,darken:number,sheen:number){
  const pigment=smooth(.015,.12,Math.max(g,b)-r);
  const value=Math.max(r,g,b);
  const highlight=smooth(.28,.70,value)*(1-smooth(.86,1,value));
  return 1+pigment*(highlight*sheen-(1-highlight*.55)*darken);
}
