import { PLANTING_SITES } from "./composition.js";
import { seeded } from "./optical-depth.js";

/** 静态地表笔触仅在模块加载时生成；不随天气或视口重新随机。 */
export const GROUND_STROKE_BUDGET = 56;
export const PLANT_ART_VIEW={x:-72,y:-116,width:144,height:130} as const;
export const PLANT_ART_ANCHOR = -PLANT_ART_VIEW.y / PLANT_ART_VIEW.height;
export function buildGroundStrokes(){
  return Array.from({length:GROUND_STROKE_BUDGET},(_,i)=>{
    const x=25+seeded(i+1500)*1150,y=382+seeded(i+1600)*196;
    const length=3+seeded(i+1700)*11;
    // 排除种植区和中央透光通道，边缘不产生覆盖真实植物的纹理。
    if((x+length>=550&&x-length<=680)||PLANTING_SITES.some(site=>Math.abs(site.x-x)<=site.rx+length+6&&Math.abs(site.y-y)<=site.ry+6))return null;
    return {id:i,x,y,length,opacity:.11+seeded(i+1800)*.16};
  }).filter((stroke):stroke is NonNullable<typeof stroke>=>stroke!==null);
}
export const GROUND_STROKES=buildGroundStrokes();
/** 保留种植中心与边界；使用不规则土壤轮廓而非六个规则光圈。 */
export function soilPath(site:typeof PLANTING_SITES[number]){
  const {x,y,rx,ry}=site;
  return "M"+(x-rx)+" "+y+" Q"+(x-rx*.73)+" "+(y-ry)+" "+(x-rx*.28)+" "+(y-ry*.82)
    +" T"+(x+rx*.43)+" "+(y-ry*.68)+" Q"+(x+rx*.94)+" "+(y-ry*.64)+" "+(x+rx)+" "+(y+ry*.12)
    +" Q"+(x+rx*.62)+" "+(y+ry)+" "+(x+rx*.08)+" "+(y+ry*.73)
    +" T"+(x-rx*.7)+" "+(y+ry*.65)+" Q"+(x-rx)+" "+(y+ry*.48)+" "+(x-rx)+" "+y+"Z";
}
