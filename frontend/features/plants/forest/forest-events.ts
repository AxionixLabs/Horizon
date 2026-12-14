import type { ForestEnvironment } from "./environment.js";

export type ForestEventKind="gust"|"leaf"|"sunbreak"|"firefly";
export interface ForestEvent { id:number;kind:ForestEventKind;duration:number;x:number;y:number;direction:1|-1;strength:number;seed:number }
type Climate=Pick<ForestEnvironment,"daylight"|"direct"|"rain"|"firefly">;
export const FOREST_EVENT_MAX_PARTICLES=5;
export function eligibleForestEvents(e:Climate):ForestEventKind[]{
  const kinds:ForestEventKind[]=["gust","leaf"];
  if(e.direct>.24&&e.rain<.1)kinds.push("sunbreak");
  if(e.firefly>.35&&e.rain<.25)kinds.push("firefly");
  return kinds;
}
export function nextForestEvent(e:Climate,id:number,previous:ForestEventKind|undefined,random:()=>number=Math.random):ForestEvent{
  const available=eligibleForestEvents(e).filter(kind=>kind!==previous);
  const kind=available[Math.floor(random()*available.length)]!;
  const direction=random()<.5?-1:1;
  const duration=kind==="gust"?5500+random()*3500:kind==="sunbreak"?4400+random()*3300:6500+random()*4000;
  return {id,kind,duration:Math.round(duration),direction,x:260+random()*680,y:140+random()*235,strength:.55+random()*.45,seed:Math.floor(random()*1000000)};
}
export function forestEventRest(first:boolean,random:()=>number=Math.random){return Math.round(first?1200+random()*1800:2500+random()*6000);}
