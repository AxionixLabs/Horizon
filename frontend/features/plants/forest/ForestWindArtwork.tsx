import { useEffect,useRef } from "react";
import { WIND_FRAME_MS,WIND_RENDER_SIZE } from "./canopy-wind-field.js";
import { createCanopyWindRenderer } from "./canopy-wind-renderer.js";
import type { ForestEnvironment } from "./environment.js";
import type { ForestEvent } from "./forest-events.js";

type Renderer=NonNullable<ReturnType<typeof createCanopyWindRenderer>>;
type State="loading"|"paused"|"ready"|"fallback";
function loadImage(url:string){
  const image=new Image();image.src=url;
  return image.decode().then(()=>{
    if(image.naturalWidth!==WIND_RENDER_SIZE.width||image.naturalHeight!==WIND_RENDER_SIZE.height)throw Error("wind artwork size mismatch");
    return image;
  });
}
/** 仅在可见且允许动态时分配 GPU；纹理替换不影响业务层，所有失败保留原画。 */
export function ForestWindArtwork({url,repairUrl,active,environment,gust}:{url:string;repairUrl?:string;active:boolean;environment:ForestEnvironment;gust:ForestEvent|null}){
  const host=useRef<HTMLCanvasElement>(null),current=useRef({active,environment,gust}),syncRef=useRef<(()=>void)|null>(null);
  useEffect(()=>{current.current={active,environment,gust};syncRef.current?.();},[active,environment,gust]);
  useEffect(()=>{
    const canvas=host.current;if(!canvas)return;
    const queries=["(prefers-reduced-motion: reduce)","(prefers-contrast: more)","(forced-colors: active)"].map(q=>window.matchMedia(q));
    const seed=Math.random()*Math.PI*2;
    let disposed=false,renderer:Renderer|null=null,source:HTMLCanvasElement|null=null,raf=0,last:number|null=null,elapsed=0,blend=0,gustStart=0,gustId:number|undefined,frames=0;
    let loading=false,attempted=false,lostContext=false,failureReason:string|null=null;
    const status=(value:State,reason?:string)=>{
      if(canvas.dataset.windRenderer!==value)canvas.dataset.windRenderer=value;
      if(reason)canvas.dataset.windFailure=reason;else delete canvas.dataset.windFailure;
    };
    const stop=()=>{if(raf)cancelAnimationFrame(raf);raf=0;last=null;blend=0;gustId=undefined;};
    const allowed=()=>current.current.active&&!document.hidden&&!queries.some(q=>q.matches);
    const release=()=>{renderer?.dispose();renderer=null;};
    const fallback=(reason:string)=>{stop();release();failureReason=reason;status("fallback",reason);};
    const tick=(now:number)=>{
      raf=0;
      if(disposed||!renderer||!allowed()){sync();return;}
      if(last===null||now-last>=WIND_FRAME_MS){
        const delta=last===null?0:Math.min((now-last)/1000,.12);
        elapsed+=delta;blend=Math.min(1,blend+delta/.65);last=now;
        const {environment:e,gust}=current.current;
        if(gust?.id!==gustId){gustId=gust?.id;gustStart=elapsed;}
        try{
          if(!renderer.draw({time:elapsed,rain:e.rain,direct:e.direct,seed,blend,gust:gust?[elapsed-gustStart,gust.duration/1000,gust.direction,gust.strength]:[0,1,0,0]})){fallback("draw");return;}
        }catch{fallback("draw");return;}
        canvas.dataset.windFrame=String(++frames);status("ready");
      }
      raf=requestAnimationFrame(tick);
    };
    const initialize=()=>{
      if(disposed||!source||attempted||!allowed()||lostContext)return;
      attempted=true;
      try{renderer=createCanopyWindRenderer(canvas,source);}catch{renderer=null;}
      if(!renderer)fallback("gpu-unavailable");
    };
    const prepare=()=>{
      if(loading||source||failureReason)return;
      loading=true;status("loading");
      void (async()=>{
        const [image,repair]=await Promise.all([loadImage(url),repairUrl?loadImage(repairUrl):Promise.resolve(null)]);
        if(disposed)return;
        const layer=document.createElement("canvas");layer.width=WIND_RENDER_SIZE.width;layer.height=WIND_RENDER_SIZE.height;
        const ctx=layer.getContext("2d");if(!ctx)throw Error("wind source unavailable");
        ctx.drawImage(image,0,0,layer.width,layer.height);if(repair)ctx.drawImage(repair,0,0,layer.width,layer.height);
        source=layer;loading=false;sync();
      })().catch(()=>{if(!disposed){loading=false;fallback("artwork");}});
    };
    const sync=()=>{
      if(disposed)return;
      if(!allowed()){stop();status("paused");return;}
      if(lostContext){status("fallback","context-lost");return;}
      if(failureReason){status("fallback",failureReason);return;}
      if(!source){prepare();return;}
      initialize();
      if(renderer&&!raf)raf=requestAnimationFrame(tick);
    };
    syncRef.current=sync;
    const lost=(event:Event)=>{event.preventDefault();lostContext=true;stop();release();status("fallback","context-lost");};
    const restored=()=>{lostContext=false;failureReason=null;attempted=false;sync();};
    canvas.addEventListener("webglcontextlost",lost);canvas.addEventListener("webglcontextrestored",restored);
    queries.forEach(q=>q.addEventListener("change",sync));document.addEventListener("visibilitychange",sync);
    delete canvas.dataset.windFrame;status("paused");sync();
    return()=>{
      disposed=true;stop();release();syncRef.current=null;source=null;
      canvas.removeEventListener("webglcontextlost",lost);canvas.removeEventListener("webglcontextrestored",restored);
      queries.forEach(q=>q.removeEventListener("change",sync));document.removeEventListener("visibilitychange",sync);
    };
  },[url,repairUrl]);
  return <foreignObject x="0" y="0" width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-artwork" aria-hidden="true" pointerEvents="none">
    <canvas ref={host} width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-canvas"/>
  </foreignObject>;
}
