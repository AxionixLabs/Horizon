import { eligibleForestEvents,forestEventRest,hasRecentRain,nextForestEvent,rareForestEvent,RARE_EVENT_GAP,RAIN_MEMORY_MS,type EventClimate,type ForestEvent,type ForestEventKind } from "./forest-events.js";

export interface ForestEventClock {
  now():number;
  schedule(callback:()=>void,delay:number):()=>void;
}
const browserClock:ForestEventClock={now:()=>Date.now(),schedule(callback,delay){const timer=setTimeout(callback,delay);return()=>clearTimeout(timer);}};
/** 单一事件时钟。天气取消立即进入休息，停用时不积攒或补播。 */
export function createForestEventClock(initial:EventClimate,emit:(event:ForestEvent|null)=>void,clock=browserClock,random:()=>number=Math.random){
  let climate=initial,rainEndedAt:number|null=null,enabled=false,disposed=false;
  let event:ForestEvent|null=null,sequence=0,previous:ForestEventKind|undefined,run=0,ordinary=RARE_EVENT_GAP;
  let cancel:(()=>void)|undefined,generation=0;
  const clear=()=>{generation++;cancel?.();cancel=undefined;};
  const publish=(next:ForestEvent|null)=>{if(event!==next){event=next;emit(next);}};
  const current=()=>({...climate,recentRain:hasRecentRain(rainEndedAt,clock.now())});
  const schedule=(callback:()=>void,delay:number)=>{
    clear();const token=generation;
    cancel=clock.schedule(()=>{if(!disposed&&enabled&&token===generation){cancel=undefined;callback();}},Math.max(0,delay));
  };
  const rest=(first:boolean)=>schedule(start,forestEventRest(first,random));
  const finish=()=>{publish(null);rest(false);};
  function start(){
    const next=nextForestEvent(current(),++sequence,previous,random,ordinary,run);
    ordinary=rareForestEvent(next.kind)?0:Math.min(RARE_EVENT_GAP,ordinary+1);
    run=previous===next.kind?run+1:1;previous=next.kind;
    publish(next);
    const remainingRain=next.kind==="drip"&&rainEndedAt!==null?rainEndedAt+RAIN_MEMORY_MS-clock.now():Infinity;
    schedule(finish,Math.min(next.duration,remainingRain));
  }
  return {
    update(next:EventClimate){
      if(disposed)return;
      if(climate.rain>=.1&&next.rain<.1)rainEndedAt=clock.now();
      if(next.rain>=.1)rainEndedAt=null;
      climate=next;
      if(event&&!eligibleForestEvents(current()).includes(event.kind))finish();
    },
    setActive(active:boolean){
      if(disposed||enabled===active)return;
      enabled=active;clear();publish(null);
      if(active)rest(true);
    },
    dispose(){if(disposed)return;disposed=true;enabled=false;clear();publish(null);}
  };
}
