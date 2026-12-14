import { useEffect,type RefObject } from "react";
import { FOREST_VIEW } from "./composition.js";
import { presenceResponse,type ForestPoint,type PresenceKind } from "./forest-presence.js";

type Target=SVGElement;
const properties=["--presence-x","--presence-y","--presence-angle","--presence-weight"] as const;
/** 只监听场景宿主；同一帧合并输入，不建立常驻 JS 帧循环、不阻止默认手势。 */
export function useForestPresence(host:RefObject<SVGSVGElement|null>,active:boolean){
  useEffect(()=>{
    const svg=host.current,stage=svg?.parentElement;
    if(!svg||!stage||!active)return;
    const queries=["(prefers-reduced-motion: reduce)","(prefers-contrast: more)","(forced-colors: active)"].map(q=>window.matchMedia(q));
    let frame=0,point:ForestPoint|null=null,touch:number|null=null;
    const touched=new Set<Target>();
    const clearTarget=(node:Target)=>{for(const property of properties)node.style.removeProperty(property);};
    const clear=()=>{
      if(frame)cancelAnimationFrame(frame);frame=0;point=null;touch=null;
      touched.forEach(clearTarget);touched.clear();
      svg.removeAttribute("data-presence-active");
    };
    const permitted=()=>!queries.some(q=>q.matches)&&!document.hidden;
    const paint=()=>{
      frame=0;
      if(!point||!permitted()){clear();return;}
      const matrix=svg.getScreenCTM();
      if(!matrix){clear();return;}
      let local:DOMPoint;
      try{local=new DOMPoint(point.x,point.y).matrixTransform(matrix.inverse());}catch{clear();return;}
      if(!Number.isFinite(local.x)||!Number.isFinite(local.y)||local.x<0||local.y<0||local.x>FOREST_VIEW.width||local.y>FOREST_VIEW.height){clear();return;}
      const next=new Set<Target>();
      for(const node of svg.querySelectorAll<Target>("[data-presence-kind]")){
        const kind=node.dataset.presenceKind as PresenceKind;
        const origin={x:Number(node.dataset.presenceX),y:Number(node.dataset.presenceY)};
        if(!Number.isFinite(origin.x)||!Number.isFinite(origin.y))continue;
        const response=presenceResponse(origin,local,kind);
        if(response.weight<.002)continue;
        node.style.setProperty("--presence-x",response.x.toFixed(2)+"px");
        node.style.setProperty("--presence-y",response.y.toFixed(2)+"px");
        node.style.setProperty("--presence-angle",response.angle.toFixed(2)+"deg");
        node.style.setProperty("--presence-weight",response.weight.toFixed(3));
        next.add(node);
      }
      touched.forEach(node=>{if(!next.has(node))clearTarget(node);});
      touched.clear();next.forEach(node=>touched.add(node));
      svg.setAttribute("data-presence-active","true");
    };
    const blocked=(event:PointerEvent)=>event.target instanceof Element&&!!event.target.closest("input,select,textarea,a,button:not(.forest-plant-node),.forest-local-actions");
    const schedule=(event:PointerEvent)=>{
      if(!permitted()||blocked(event)){clear();return;}
      point={x:event.clientX,y:event.clientY};
      if(!frame)frame=requestAnimationFrame(paint);
    };
    const move=(event:PointerEvent)=>{
      if(event.pointerType==="touch"){
        // 触摸仅在按下瞬间产生反馈，滑动交还浏览器滚动。
        if(touch===event.pointerId&&point&&Math.hypot(event.clientX-point.x,event.clientY-point.y)>12)clear();
        return;
      }
      if(event.isPrimary)schedule(event);
    };
    const down=(event:PointerEvent)=>{
      if(!event.isPrimary)return;
      if(event.pointerType==="touch")touch=event.pointerId;
      schedule(event);
    };
    const up=(event:PointerEvent)=>{if(event.pointerType==="touch"||event.type==="pointercancel")clear();};
    const visibility=()=>{if(document.hidden)clear();};
    const media=()=>{if(!permitted())clear();};
    const options={passive:true};
    stage.addEventListener("pointermove",move,options);
    stage.addEventListener("pointerdown",down,options);
    stage.addEventListener("pointerleave",clear,options);
    window.addEventListener("pointerup",up,options);
    window.addEventListener("pointercancel",up,options);
    window.addEventListener("blur",clear);
    document.addEventListener("visibilitychange",visibility);
    queries.forEach(q=>q.addEventListener("change",media));
    return()=>{
      clear();
      stage.removeEventListener("pointermove",move);stage.removeEventListener("pointerdown",down);stage.removeEventListener("pointerleave",clear);
      window.removeEventListener("pointerup",up);window.removeEventListener("pointercancel",up);window.removeEventListener("blur",clear);
      document.removeEventListener("visibilitychange",visibility);queries.forEach(q=>q.removeEventListener("change",media));
    };
  },[host,active]);
}
