import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import { PLANT_ART_VIEW } from "./art-composition.js";
import { paintMaterial } from "./paint-material.js";

export const BOTANICAL_FORMS=["broadleaf","fern","flower","succulent","other"] as const satisfies readonly PlantConfig["form"][];
export const BOTANICAL_CELL={width:PLANT_ART_VIEW.width*2,height:PLANT_ART_VIEW.height*2} as const;
export const BOTANICAL_SIZE={width:BOTANICAL_CELL.width*BOTANICAL_FORMS.length,height:BOTANICAL_CELL.height} as const;
export const BOTANICAL_BYTE_BUDGET=180_000;
export function botanicalFrame(form:PlantConfig["form"]){
  const index=BOTANICAL_FORMS.indexOf(form);
  if(index<0)throw new RangeError("未知植株形态");
  return {x:PLANT_ART_VIEW.x-index*PLANT_ART_VIEW.width,y:PLANT_ART_VIEW.y,width:BOTANICAL_SIZE.width/2,height:BOTANICAL_SIZE.height/2};
}
export function botanicalMaterial(e:ForestEnvironment){
  const material=paintMaterial(e,"understory");
  // 同一颜料调色，低照度下仅补偿少量识别亮度，不伪造光源。
  const brightness=Math.round((material.brightness+.11*(1-e.daylight))*1000)/1000;
  return {...material,brightness,filter:"brightness("+brightness+") saturate("+material.saturation+") hue-rotate("+material.hue+"deg)"};
}
