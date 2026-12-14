import { PLANTING_SITES,type PlantingSiteId } from "./composition.js";
import { CANOPY_SITES,type IllustrationSite } from "./illustration-layout.js";
import { embeddedPlantFrame } from "./illustration-botanical.js";

export type ForestProjection="legacy"|"canopy";
/** 持久化位置 ID 不变；场景、命中区、选择焦点与原位操作共用此投影。 */
export function forestPlantSite(id:PlantingSiteId,projection:ForestProjection):IllustrationSite{
  const site=(projection==="canopy"?CANOPY_SITES:PLANTING_SITES).find(s=>s.id===id);
  if(!site)throw new RangeError("未知种植位置");
  return site;
}
export function forestPlantHit(id:PlantingSiteId,projection:ForestProjection){
  const site=forestPlantSite(id,projection);
  return {site,frame:embeddedPlantFrame(site)};
}
export function activeForestProjection(requested:boolean,status:"loading"|"ready"|"failed"):ForestProjection{
  return requested&&status==="ready"?"canopy":"legacy";
}
