import { useEffect,useRef,useState } from "react";
import type { ForestEnvironment } from "./environment.js";
import { eligibleForestEvents,forestEventRest,nextForestEvent,hasRecentRain,rareForestEvent,RARE_EVENT_GAP,type ForestEvent,type ForestEventKind } from "./forest-events.js";

/** 只有可见、允许动态的场景运行单一计时器。休眠不累积事件，恢复不补播。 */
export function useForestEvents(active:boolean,e:ForestEnvironment){
  const [event,setEvent]=useState<ForestEvent|null>(null);
  const [motion,setMotion]=useState(false);
  const environment=useRef(e),sequence=useRef(0),previous=useRef<ForestEventKind|undefined>(undefined);
  const rainEndedAt=useRef<number|null>(null),ordinary=useRef(RARE_EVENT_GAP),previousRun=useRef(0);
  useEffect(()=>{
    if(environment.current.rain>=.1&&e.rain<.1)rainEndedAt.current=Date.now();
    if(e.rain>=.1)rainEndedAt.current=null;
    environment.current=e;
  },[e]);
  useEffect(()=>{
    const queries=["(prefers-reduced-motion: reduce)","(prefers-contrast: more)","(forced-colors: active)"].map(q=>window.matchMedia(q));
    const update=()=>setMotion(!queries.some(q=>q.matches));
    queries.forEach(q=>q.addEventListener("change",update));update();
    return()=>queries.forEach(q=>q.removeEventListener("change",update));
  },[]);
  useEffect(()=>{
    setEvent(null);
    if(!active||!motion)return;
    let disposed=false,timer:ReturnType<typeof setTimeout>;
    const rest=(first:boolean)=>{timer=setTimeout(start,forestEventRest(first));};
    const start=()=>{
      if(disposed)return;
      const climate={...environment.current,recentRain:hasRecentRain(rainEndedAt.current,Date.now())};
      const next=nextForestEvent(climate,++sequence.current,previous.current,Math.random,ordinary.current,previousRun.current);
      ordinary.current=rareForestEvent(next.kind)?0:Math.min(RARE_EVENT_GAP,ordinary.current+1);
      previousRun.current=previous.current===next.kind?previousRun.current+1:1;
      previous.current=next.kind;setEvent(next);
      timer=setTimeout(()=>{if(!disposed){setEvent(null);rest(false);}},next.duration);
    };
    rest(true);
    return()=>{disposed=true;clearTimeout(timer);};
  },[active,motion]);
  const allowed=event===null||eligibleForestEvents({...e,recentRain:hasRecentRain(rainEndedAt.current,Date.now())}).includes(event.kind);
  // 环境突变中断的事件不得在天气再次切换后复活。
  useEffect(()=>{if(!allowed)setEvent(null);},[allowed]);
  return active&&motion&&event&&allowed?event:null;
}
