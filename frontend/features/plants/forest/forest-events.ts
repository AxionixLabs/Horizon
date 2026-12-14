import type { ForestEnvironment } from "./environment.js";

export type ForestEventKind="gust"|"leaf"|"sunbreak"|"firefly"|"butterfly"|"drip";
export interface ForestEvent { id:number;kind:ForestEventKind;duration:number;x:number;y:number;direction:1|-1;strength:number;seed:number }
export type EventClimate=Pick<ForestEnvironment,"daylight"|"direct"|"rain"|"firefly">&{recentRain?:boolean};
export const FOREST_EVENT_MAX_PARTICLES=5;
export const RAIN_MEMORY_MS=8*60_000;
export const RARE_EVENT_GAP=3;
const weights:Record<ForestEventKind,number>={gust:7,leaf:5,sunbreak:4,firefly:4,butterfly:1,drip:2};
export function rareForestEvent(kind:ForestEventKind){return kind==="butterfly"||kind==="drip";}
export function hasRecentRain(endedAt:number|null,now:number){return endedAt!==null&&now>=endedAt&&now-endedAt<RAIN_MEMORY_MS;}
export function eligibleForestEvents(e:EventClimate):ForestEventKind[]{
  const kinds:ForestEventKind[]=["gust","leaf"];
  if(e.direct>.24&&e.rain<.1)kinds.push("sunbreak");
  if(e.firefly>.35&&e.rain<.25)kinds.push("firefly");
  if(e.daylight>.65&&e.direct>.2&&e.rain<.1)kinds.push("butterfly");
  if(e.recentRain&&e.rain<.1)kinds.push("drip");
  return kinds;
}
export function nextForestEvent(e:EventClimate,id:number,previous:ForestEventKind|undefined,random:()=>number=Math.random,ordinarySinceRare=RARE_EVENT_GAP,previousRun=1):ForestEvent{
  const eligible=eligibleForestEvents(e).filter(kind=>!rareForestEvent(kind)||ordinarySinceRare>=RARE_EVENT_GAP);
  // 两种常态事件时强制交替会暴露周期；低权重允许一次重复，不允许连续三次。
  const allowRepeat=eligible.length===2&&previousRun<2&&previous!==undefined&&!rareForestEvent(previous);
  const available=eligible.filter(kind=>kind!==previous||allowRepeat);
  const weight=(kind:ForestEventKind)=>weights[kind]*(kind===previous?0.22:1);
  const total=available.reduce((sum,kind)=>sum+weight(kind),0);
  let cursor=random()*total;
  let kind=available[available.length-1]!;
  for(const candidate of available){cursor-=weight(candidate);if(cursor<0){kind=candidate;break;}}
  const direction=random()<.5?-1:1;
  const duration=kind==="gust"?5500+random()*3500:kind==="sunbreak"?4400+random()*3300:kind==="butterfly"?7200+random()*2800:kind==="drip"?4200+random()*2000:6500+random()*4000;
  return {id,kind,duration:Math.round(duration),direction,x:260+random()*680,y:140+random()*235,strength:.55+random()*.45,seed:Math.floor(random()*1000000)};
}
export function forestEventRest(first:boolean,random:()=>number=Math.random){return Math.round(first?1200+random()*1800:2500+random()*6000);}
