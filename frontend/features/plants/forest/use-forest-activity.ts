import { useEffect, useRef, useState } from "react";

/** 统一可见性门禁：离屏、隐藏及卸载不保留运行中的观察器。 */
export function useForestActivity(){
  const host=useRef<SVGSVGElement>(null);
  const [active,setActive]=useState(false);
  useEffect(()=>{
    const element=host.current;
    if(!element)return;
    let intersecting=typeof IntersectionObserver==="undefined",disposed=false;
    const update=()=>{if(!disposed)setActive(intersecting&&!document.hidden);};
    const observer=typeof IntersectionObserver==="undefined"?undefined:new IntersectionObserver(entries=>{
      intersecting=entries.some(entry=>entry.target===element&&entry.isIntersecting&&entry.intersectionRatio>0);
      update();
    });
    document.addEventListener("visibilitychange",update);
    observer?.observe(element);update();
    return()=>{disposed=true;observer?.disconnect();document.removeEventListener("visibilitychange",update);};
  },[]);
  return {host,active};
}
