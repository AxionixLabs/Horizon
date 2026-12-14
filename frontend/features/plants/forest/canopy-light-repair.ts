import { CANOPY_ART } from "./illustration-layout.js";
import { FOREST_VIEW } from "./composition.js";

/** 仅针对锁定原画的局部透明光斑修复。原画身份与尺寸必须一致。 */
export const CANOPY_LIGHT_REPAIR={
  name:"canopy-light-repair.webp",
  sourceBlob:"3a9d76a4726e8f8b0ea48459ac967ef5fef4363c",
  gitBlob:"7ab0051ff2b4b664fa463faab36520f0b109eb28",
  sha256:"6cd7e4cd89a932a4ac8ea73a00945dcff7d115a7275373bb8f5da184bd09489c",
  width:1200,height:600,bytes:24476,
  repairedPoints:41,coveredPixels:10589,
} as const;
export const CANOPY_LIGHT_REPAIR_BUDGET=40000;
export function supportsCanopyLightRepair(sourceBlob:string|undefined){
  return sourceBlob===CANOPY_LIGHT_REPAIR.sourceBlob&&CANOPY_ART.gitBlob===CANOPY_LIGHT_REPAIR.sourceBlob&&
    CANOPY_LIGHT_REPAIR.width===FOREST_VIEW.width&&CANOPY_LIGHT_REPAIR.height===FOREST_VIEW.height;
}
