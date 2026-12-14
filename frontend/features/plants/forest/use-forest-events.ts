import { useEffect,useRef,useState } from "react";
import type { ForestEnvironment } from "./environment.js";
import { eligibleForestEvents,forestEventRest,nextForestEvent,type ForestEvent,type ForestEventKind } from "./forest-events.js";

/** 只有可见、允许动态的场景运行单一计时器。休眠不累积事件，恢复不补播。 */
export function useForestEvents(active:boolean,e:ForestEnvironment){
  const [event,setEvent]=useState<ForestEvent|null>(null);
  const [motion,setMotion]=useState(false);
  const environment=useRef(e),sequence=useRef(0),previous=useRef<ForestEventKind|undefined>(undefined);
  useEffect(()=>{environment.current=e;},[e]);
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
      const next=nextForestEvent(environment.current,++sequence.current,previous.current);
      previous.current=next.kind;setEvent(next);
      timer=setTimeout(()=>{if(!disposed){setEvent(null);rest(false);}},next.duration);
    };
    rest(true);
    return()=>{disposed=true;clearTimeout(timer);};
  },[active,motion]);
  return active&&motion&&event&&eligibleForestEvents(e).includes(event.kind)?event:null;
}
