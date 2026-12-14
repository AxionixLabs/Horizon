import type { ForestEnvironment } from "./environment.js";
import { illustrationLighting } from "./illustration-lighting.js";
import { toneEndpoints,toneFilter } from "./light-adaptation.js";
import { FOREST_VIEW } from "./composition.js";

const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n));
const round=(n:number)=>Math.round(n*10000)/10000;

/** 同一个空间光场：背景基础曝光、各株环境受光、公共空气与湿润层。
 * 原画仍有烘焙暖光及光点；本模型只控制额外的动态光学，不重绘美术。
 */
export function canopyAtmosphere(e:ForestEnvironment){
  const light=illustrationLighting(e);
  const endpoints=toneEndpoints(e);
  const saturation=round(.91+.10*e.daylight-.16*e.fog);
  const hue=round(e.paintHue*.55),tone=toneFilter(endpoints.black,endpoints.white,saturation,hue);
  return {...light,backgroundExposure:tone.brightness,saturation,hue,tone,backgroundFilter:tone.filter};
}

/** 按原画投影计算局部植物受光。光源变化不改变植株坐标或形态。 */
export function canopyPlantLight(e:ForestEnvironment,x:number,y:number,form?:string){
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>FOREST_VIEW.width||y<0||y>FOREST_VIEW.height)throw new RangeError("植株光场位置无效");
  const m=canopyAtmosphere(e);
  const u=x/FOREST_VIEW.width,v=y/FOREST_VIEW.height;
  const distance=Math.hypot((u-m.warmX)/.64,(v-.32)/.9);
  const direct=clamp(1-distance,0,1)*m.warmLight;
  const depth=clamp((v-.55)/.45,0,1);
  // 已有蕨类图集保留细叶纹理，阴天略提中间调，湿润时略降曝光；无额外叠层。
  const velvet=form==="fern";
  const ambient=velvet?e.daylight*(1-e.direct)*.018-e.wetness*.025:0;
  const white=round(clamp(m.tone.white*(.89+.10*depth)+direct*.09+ambient,.60,.98));
  const saturation=round(clamp(m.saturation*(.91+.07*depth)*(velvet?.96:1),.64,1.04));
  const hue=round(m.hue-2*(1-e.daylight));
  const tone=toneFilter(m.tone.black*(.86+.14*depth),white,saturation,hue);
  return {brightness:tone.brightness,saturation,hue,filter:tone.filter};
}
