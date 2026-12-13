import { FOREST_VIEW,PLANTING_SITES,type PlantingSiteId } from "./composition.js";
import { ENCHANTED_ART } from "./illustration-contract.js";

export interface IllustrationSite {id:PlantingSiteId;x:number;y:number;rx:number;ry:number}
export const NEUTRAL_ART={
  name:"enchanted-neutral.webp",width:1200,height:600,bytes:314368,
  sha256:"1357ff54936e93d58c6ef5255682bc79d5eb40024cd763e0eb959deef9d9517c",
  gitBlob:"e2f8acf1cf900fe7890da2a14eb56f17fc3854f7",
  source:"OpenAI ImageGen · 86318597-063d-4fe3-a76d-a23ac3ae9caf",
  stage:"terrain-review",
} as const;
export const CANOPY_ART={
  name:"enchanted-canopy.webp",width:1200,height:600,bytes:225978,
  sha256:"8828930f8c959d0966d330b852b9461effefb254b6a05dfc85907f75a91ad40a",
  gitBlob:"3a9d76a4726e8f8b0ea48459ac967ef5fef4363c",
  source:"OpenAI ImageGen · 9839ee18-00c3-4ac1-a611-0e9ee1d21039",
  stage:"composition-approved",
} as const;
export type IllustrationArt=typeof ENCHANTED_ART|typeof NEUTRAL_ART|typeof CANOPY_ART;
export type IllustrationId="canopy"|"neutral"|"glowing";

/** 隐形根部锚点，连续林下植被不挖空；仅校对候选投影，不重写生产 ID。 */
export const CANOPY_SITES=[
  {id:"fern-bank",x:215,y:455,rx:45,ry:12},
  {id:"morning-bank",x:420,y:425,rx:36,ry:10},
  {id:"light-bank",x:748,y:435,rx:38,ry:10},
  {id:"moss-bank",x:1010,y:478,rx:47,ry:12},
  {id:"near-left",x:365,y:551,rx:55,ry:15},
  {id:"near-right",x:835,y:556,rx:57,ry:15},
] as const satisfies readonly IllustrationSite[];
export const ILLUSTRATION_DEFAULT:IllustrationId="canopy";

/** 此坐标只属于新插画校对，不修改持久化位置 ID 或生产投影。 */
export const NEUTRAL_SITES=[
  {id:"fern-bank",x:292,y:368,rx:56,ry:14},
  {id:"morning-bank",x:507,y:316,rx:44,ry:12},
  {id:"light-bank",x:774,y:334,rx:47,ry:12},
  {id:"moss-bank",x:993,y:374,rx:56,ry:14},
  {id:"near-left",x:427,y:440,rx:64,ry:17},
  {id:"near-right",x:833,y:457,rx:68,ry:17},
] as const satisfies readonly IllustrationSite[];
export const ILLUSTRATION_LAYOUTS={
  canopy:{art:CANOPY_ART,sites:CANOPY_SITES,terrain:"embedded-review",label:"萤火流光 · 已选构图"},
  neutral:{art:NEUTRAL_ART,sites:NEUTRAL_SITES,terrain:"candidate",label:"干燥林地基础原画"},
  glowing:{art:ENCHANTED_ART,sites:PLANTING_SITES,terrain:"blocked",label:"幻光溪流原画"},
} as const;
export const ILLUSTRATION_TOTAL_BUDGET=950000;
export function assertIllustrationAsset(art:IllustrationArt,bytes:number,digest:string,width?:number,height?:number){
  if(bytes!==art.bytes||bytes>350000||digest!==art.sha256)throw new Error("素材与当前校对版本不一致");
  if((width!==undefined||height!==undefined)&&(width!==FOREST_VIEW.width||height!==FOREST_VIEW.height))throw new Error("素材投影必须保持 1200×600");
}
export function assertIllustrationSites(sites:readonly IllustrationSite[]){
  const ids=new Set(sites.map(site=>site.id));
  if(sites.length!==PLANTING_SITES.length||ids.size!==sites.length||PLANTING_SITES.some(site=>!ids.has(site.id)))throw new Error("种植 ID 不完整");
  for(const s of sites){
    if(![s.x,s.y,s.rx,s.ry].every(Number.isFinite)||s.rx<=0||s.ry<=0||s.x-s.rx<0||s.y-s.ry<0||s.x+s.rx>FOREST_VIEW.width||s.y+s.ry>FOREST_VIEW.height)throw new Error("种植投影超出边界");
    for(const other of sites)if(s!==other&&Math.abs(s.x-other.x)<s.rx+other.rx&&Math.abs(s.y-other.y)<s.ry+other.ry)throw new Error("种植区域重叠");
  }
}
