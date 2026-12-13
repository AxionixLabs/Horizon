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

/** 固定林下笔触批次；全部静态合并路径，不产生逐叶 DOM。 */
export const UNDERSTORY_BUDGET=96;
export function buildUnderstory(){
  const batches=Array.from({length:2},()=>Array.from({length:5},()=>[] as string[]));
  const roots:{x:number;y:number;r:number}[]=[];
  const veins=[[] as string[],[] as string[]];
  const leafBounds:{left:number;right:number;top:number;bottom:number}[]=[];
  const n=(v:number)=>Math.round(v*10)/10;
  for(let i=0;i<UNDERSTORY_BUDGET;i++){
    const y=334+seeded(i+2100)*266,x=15+seeded(i+2200)*1170;
    const size=(.45+(y-334)/266*.75)*(.7+seeded(i+2300)*.65),r=34*size;
    if(x+r>550&&x-r<680&&y<570)continue;
    if(PLANTING_SITES.some(site=>Math.abs(x-site.x)<site.rx+r+5&&Math.abs(y-site.y)<site.ry+22*size))continue;
    roots.push({x,y,r});
    const layer=y<450?0:1;
    const count=5+Math.floor(seeded(i+2400)*4);
    const form=i%3,toneBase=Math.floor(seeded(i+5900)*5);
    for(let j=0;j<count;j++){
      const a=(-1.24+2.48*j/(count-1))+(seeded(i*9+j+2500)-.5)*.48;
      const l=(24+seeded(i*9+j+3500)*44)*size,w=(4+seeded(i*9+j+4500)*10)*size;
      const tx=x+Math.sin(a)*l,ty=y-Math.cos(a)*l;
      const nx=Math.cos(a)*w,ny=Math.sin(a)*w;
      const waist=form===0?.43:form===1?.63:.52;
      const px=x+(tx-x)*waist,py=y+(ty-y)*waist;
      const breadth=form===0?1.55:form===1?.56:1.05;
      const ax=px-nx*breadth,ay=py-ny*breadth,bx=px+nx*breadth*.76,by=py+ny*breadth*.76;
      const bounds={left:Math.min(x,tx,ax,bx),right:Math.max(x,tx,ax,bx),top:Math.min(y,ty,ay,by),bottom:Math.max(y,ty,ay,by)};
      if(PLANTING_SITES.some(site=>bounds.left<site.x+site.rx+2&&bounds.right>site.x-site.rx-2&&bounds.top<site.y+site.ry+2&&bounds.bottom>site.y-site.ry-2))continue;
      leafBounds.push(bounds);
      const d='M'+n(x)+' '+n(y)+' Q'+n(ax)+' '+n(ay)+' '+n(tx)+' '+n(ty)+' Q'+n(bx)+' '+n(by)+' '+n(x)+' '+n(y)+'Z';
      const tone=j%4===0?(toneBase+1)%5:toneBase;
      batches[layer]![tone]!.push(d);
      if(j%2===0)veins[layer]!.push("M"+n(x)+" "+n(y)+" Q"+n(px)+" "+n(py)+" "+n(tx)+" "+n(ty));
    }
  }
  return {roots,leafBounds,veins:veins.map(paths=>paths.join(' ')),batches:batches.map(layer=>layer.map(paths=>paths.join(' ')))};
}
export const UNDERSTORY=buildUnderstory();
