import { WIND_REGIONS,windSpatialWeight } from "./canopy-wind-field.js";
import { windShift } from "./wind-temporal.js";
import type { WindFrame } from "./canopy-wind-renderer.js";
import { seeded } from "./optical-depth.js";
import type { ForestEvent } from "./forest-events.js";

/** 当前原画的保守手工叶缘坐标；随原画版本锁定，不复用于其他图片。 */
export const DEW_ANCHORS=[
  {id:"west-tip",x:277,y:214,rx:2.4,ry:3.5},
  {id:"west-fold",x:215,y:248,rx:2.0,ry:2.8},
  {id:"east-tip",x:1035,y:344,rx:2.3,ry:3.2},
  {id:"east-fold",x:1123,y:352,rx:1.9,ry:2.7},
] as const;
export type DewAnchor=typeof DEW_ANCHORS[number];
export function dripAnchors(event:ForestEvent){
  const start=Math.floor(seeded(event.seed+2)*DEW_ANCHORS.length);
  return Array.from({length:1+Math.floor(seeded(event.seed)*2)},(_,i)=>DEW_ANCHORS[(start+i)%DEW_ANCHORS.length]!);
}
/** 反向采样 p-displacement(p)=anchor 的固定点近似，使水珠与叶片同位移。 */
export function createDewProjection(frame:WindFrame){
  const vectors=WIND_REGIONS.map(region=>({region,shift:windShift(region,frame)}));
  return (anchor:DewAnchor)=>{
  let x:number=anchor.x,y:number=anchor.y;
  for(let i=0;i<5;i++){
    let dx=0,dy=0;
    for(const {region,shift} of vectors){const w=windSpatialWeight(region,x,y);dx+=shift[0]*w;dy+=shift[1]*w;}
    x=anchor.x+Math.max(-9,Math.min(9,dx));y=anchor.y+Math.max(-9,Math.min(9,dy));
  }
    return {x,y};
  };
}
/** 单点调用保留同一求解器，场景每帧复用投影。 */
export function dewPosition(anchor:DewAnchor,frame:WindFrame){return createDewProjection(frame)(anchor);}
/** 装饰性凝露记忆独立于真实植物状态；湿润渐入，雨停后长尾衰减。 */
export function approachDew(current:number,rain:number,seconds:number){
  const target=rain>=.1?1:0,tau=target>current?2.5:90;
  return Math.max(0,Math.min(1,current+(target-current)*(1-Math.exp(-Math.max(0,seconds)/tau))));
}
export function dewOpacity(moisture:number,daylight:number){
  const wet=Math.max(0,Math.min(1,moisture)),day=Math.max(0,Math.min(1,daylight));
  return Math.max(0,(wet-.06)/.94)*(.36+.44*day);
}
