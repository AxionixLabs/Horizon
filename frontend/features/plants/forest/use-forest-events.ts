import { useEffect,useRef,useState } from "react";
import type { ForestEnvironment } from "./environment.js";
import { eligibleForestEvents,type ForestEvent } from "./forest-events.js";
import { createForestEventClock } from "./forest-event-clock.js";

/** 时钟只由可见性及系统动态偏好驱动；天气更新不重建时钟。 */
export function useForestEvents(active:boolean,e:ForestEnvironment){
  const [event,setEvent]=useState<ForestEvent|null>(null);
  const [motion,setMotion]=useState(false);
  const latest=useRef(e),clock=useRef<ReturnType<typeof createForestEventClock>|null>(null);
  useEffect(()=>{latest.current=e;clock.current?.update(e);},[e]);
  useEffect(()=>{
    const instance=createForestEventClock(latest.current,setEvent);clock.current=instance;
    return()=>{instance.dispose();clock.current=null;};
  },[]);
  useEffect(()=>{
    const queries=["(prefers-reduced-motion: reduce)","(prefers-contrast: more)","(forced-colors: active)"].map(q=>window.matchMedia(q));
    const update=()=>setMotion(!queries.some(q=>q.matches));
    queries.forEach(q=>q.addEventListener("change",update));update();
    return()=>queries.forEach(q=>q.removeEventListener("change",update));
  },[]);
  useEffect(()=>{clock.current?.setActive(active&&motion);},[active,motion]);
  // 渲染当帧先屏蔽不合天气的事件，随后由时钟取消并进入随机休息。
  const allowed=event===null||eligibleForestEvents({...e,recentRain:event.kind==="drip"}).includes(event.kind);
  return active&&motion&&allowed?event:null;
}
