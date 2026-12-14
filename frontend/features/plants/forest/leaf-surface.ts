/** 颜料表面响应是艺术近似，不代表实际叶片湿度或物理 BRDF。 */
export interface LeafClimate {wetness:number;daylight:number;direct:number;lightX:number}
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const smooth=(a:number,b:number,v:number)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t);};
export const LEAF_SURFACE_LIMITS={darken:.072,sheen:.14,transmission:.065,velvet:.048} as const;
export function approachLeafClimate(previous:LeafClimate,target:LeafClimate,seconds:number):LeafClimate{
  const approach=(a:number,b:number,tau:number)=>a+(b-a)*(1-Math.exp(-Math.max(0,seconds)/tau));
  return {wetness:approach(previous.wetness,target.wetness,target.wetness>previous.wetness?1.4:8),
    daylight:approach(previous.daylight,target.daylight,1.15),direct:approach(previous.direct,target.direct,1.15),
    lightX:approach(previous.lightX,target.lightX,1.8)};
}
/** 每个区域每帧只计算四项系数；回摆时微光改变，远冠保持克制。 */
export function leafSurfaceCoefficients(climate:LeafClimate|undefined,region:{x:number;id:string},shift:number,blend=1){
  if(!climate)return [0,0,0,0] as const;
  const wet=clamp(climate.wetness),day=clamp(climate.daylight),direct=Math.min(day,clamp(climate.direct));
  const depth=region.id.includes("crown")?.52:1;
  // 前景蕨叶与混合林下植被为绒面区；宽叶和远冠保留既有光学个性。
  const velvet=region.id==="front-fern";
  const facing=clamp(.58+.30*(clamp(climate.lightX)-region.x/1200)+shift/24);
  const darken=LEAF_SURFACE_LIMITS.darken*wet*depth*(velvet?.84:1)*clamp(blend);
  const waxFacing=facing*(.55+.45*facing);
  const sheen=Math.min(LEAF_SURFACE_LIMITS.sheen,depth*(.024*direct+wet*(.018+.075*day+.045*direct))*waxFacing)*(velvet?.23:1)*clamp(blend);
  // 背光的透射倾向与正面蜡质反射互补，夜间及低直射不伪造光源。
  const transmission=LEAF_SURFACE_LIMITS.transmission*depth*direct*(.35+.65*(1-facing))*(1-.35*wet)*(velvet?.40:1)*clamp(blend);
  const diffuse=velvet?LEAF_SURFACE_LIMITS.velvet*day*(1-.55*direct)*(1-.25*wet)*clamp(blend):0;
  return [darken,sheen,transmission,diffuse] as const;
}
/** 绿青颜料及中高亮叶脉才响应，已有白光点与暗色不被抬亮。输入 RGB 为 [0,1]。 */
export function leafSurfaceGain(r:number,g:number,b:number,darken:number,sheen:number){
  const pigment=smooth(.015,.12,Math.max(g,b)-r);
  const value=Math.max(r,g,b);
  const highlight=smooth(.28,.70,value)*(1-smooth(.86,1,value));
  return 1+pigment*(highlight*sheen-(1-highlight*.55)*darken);
}

/** 仅针对绿色中亮颜料的暖透光近似，不识别实际叶缘、叶脉或厚度。 */
export function leafTransmission(r:number,g:number,b:number,transmission:number){
  const green=smooth(.025,.16,g-r)*smooth(-.015,.10,g-b);
  const mid=smooth(.23,.55,g)*(1-smooth(.78,.96,g));
  return green*mid*transmission;
}
export function leafChannelGain(base:number,transmission:number,channel:number){
  const tint=channel===0?1.0:channel===1?.65:-.20;
  return Math.max(1-LEAF_SURFACE_LIMITS.darken,Math.min(1+LEAF_SURFACE_LIMITS.sheen,base+transmission*tint));
}

/** 绒面只提升绿色、青绿色的中暗调；不抬升纯黑、白光点或明亮叶尖。 */
export function velvetDiffuseGain(r:number,g:number,b:number,amount:number){
  const pigment=smooth(.025,.13,Math.max(g,b)-r);
  const value=Math.max(r,g,b);
  const soft=smooth(.08,.32,value)*(1-smooth(.50,.80,value));
  return pigment*soft*amount;
}
