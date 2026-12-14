import { CANOPY_ART } from "./illustration-layout.js";
import { CANOPY_OCCLUSION } from "./canopy-occlusion.js";
import { seeded } from "./optical-depth.js";
import type { ForestEvent } from "./forest-events.js";
export type EventDepth="middle"|"near";
export const EVENT_DEPTH_BLOB="3a9d76a4726e8f8b0ea48459ac967ef5fef4363c";
/** 原画人工校对的树干内核，避开风动边缘；只影响装饰对象。 */
export const EVENT_TRUNKS=[
  [[263,160],[271,160],[269,299],[267,385],[259,385],[261,290]],
  [[360,100],[369,100],[360,240],[352,379],[344,379],[351,240]],
  [[426,115],[431,115],[430,270],[425,352],[420,352],[423,270]],
  [[551,115],[557,115],[553,245],[544,383],[539,383],[546,245]],
  [[760,117],[765,117],[770,240],[779,368],[773,368],[765,240]],
  [[848,118],[854,118],[862,248],[881,386],[875,386],[856,248]],
  [[976,120],[984,120],[991,248],[999,327],[992,327],[985,248]],
  [[1069,125],[1077,125],[1093,239],[1104,326],[1097,326],[1086,239]],
] as const;
export const EVENT_LEAF_EDGES=Object.values(CANOPY_OCCLUSION).flatMap(polygons=>Array.from(polygons as readonly (readonly (readonly [number,number])[])[]));
export function supportsEventDepth(blob:string|undefined){return blob===EVENT_DEPTH_BLOB&&CANOPY_ART.gitBlob===EVENT_DEPTH_BLOB;}
export function eventDepth(event:ForestEvent):EventDepth{
  if(event.kind==="butterfly"||event.kind==="sunbreak")return "middle";
  if(event.kind==="drip")return "near";
  return seeded(event.seed+41)<.7?"middle":"near";
}
export function eventDepthOpacity(event:ForestEvent,depth:EventDepth){
  if(event.kind==="sunbreak")return 1;
  return depth==="middle"?.78:.94;
}
