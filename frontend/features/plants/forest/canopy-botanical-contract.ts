import { BOTANICAL_SIZE, BOTANICAL_CELL, BOTANICAL_FORMS } from "./botanical-material.js";

/** 已选森林专用插画资产。保持原有五形态、根部锚定及 UV 不变。 */
export const CANOPY_BOTANICAL_ART={
  name:"botanical-canopy.webp",width:BOTANICAL_SIZE.width,height:BOTANICAL_SIZE.height,
  bytes:150092,sha256:"4eb35c9815b7f43c3b96704b5fa0d60eeb29a4ab39cb166418d3479f73f4adaf",
  gitBlob:"1e2b15da4b3e7f5d9dc574d6457cddd4a11bce5b",
  source:"OpenAI ImageGen · ef97e478-9453-493c-9e1a-71c77578b654",
  forms:BOTANICAL_FORMS,cell:BOTANICAL_CELL,
} as const;
export const CANOPY_BOTANICAL_BUDGET=180_000;
export type BotanicalArtVariant="legacy"|"canopy";
type LoadState="loading"|"ready"|"failed";
/** 失败只回退到本地旧素材，旧素材也失败才使用矢量；选择与真实业务无关。 */
export function selectBotanicalArt(requested:BotanicalArtVariant,canopy:LoadState,legacy:LoadState){
  if(requested==="canopy"&&canopy==="ready")return {variant:"canopy" as const,status:"ready" as const};
  if(requested==="canopy"&&canopy==="loading")return {variant:"legacy" as const,status:"loading" as const};
  return {variant:"legacy" as const,status:legacy};
}
