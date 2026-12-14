import { useEffect,useRef } from "react";
import { WIND_FRAME_MS,WIND_RENDER_SIZE } from "./canopy-wind-field.js";
import { createCanopyWindRenderer } from "./canopy-wind-renderer.js";
import type { ForestEnvironment } from "./environment.js";
import type { ForestEvent } from "./forest-events.js";

function loadImage(url:string){
  const image=new Image();image.src=url;
  return image.decode().then(()=>image);
}
type Renderer=NonNullable<ReturnType<typeof createCanopyWindRenderer>>;
/** 原画与光斑修复合成一次；动态纹理覆盖原画，不重复叠加半透明枝叶。 */
export function ForestWindArtwork({url,repairUrl,active,environment,gust}:{url:string;repairUrl?:string;active:boolean;environment:ForestEnvironment;gust:ForestEvent|null}){
  const host=useRef<HTMLCanvasElement>(null),current=useRef({active,environment,gust}),syncRef=useRef<(()=>void)|null>(null);
  useEffect(()=>{current.current={active,environment,gust};syncRef.current?.();},[active,environment,gust]);
  useEffect(()=>{
    const canvas=host.current;if(!canvas)return;
    const queries=["(prefers-reduced-motion: reduce)","(prefers-contrast: more)","(forced-colors: active)"].map(q=>window.matchMedia(q));
    const seed=Math.random()*Math.PI*2;
    let disposed=false,renderer:Renderer|null=null,source:HTMLCanvasElement|null=null,raf=0,last=0,elapsed=0,gustStart=0,gustId:number|undefined,frames=0;
    const status=(value:string)=>{canvas.dataset.windRenderer=value;};
    const stop=()=>{if(raf)cancelAnimationFrame(raf);raf=0;last=0;};
    const allowed=()=>current.current.active&&!document.hidden&&!queries.some(q=>q.matches);
    const tick=(now:number)=>{
      raf=0;
      if(disposed||!renderer||!allowed()){sync();return;}
      if(!last||now-last>=WIND_FRAME_MS){
        elapsed+=last?Math.min((now-last)/1000,.12):0;
        last=now;
        const {environment:e,gust}=current.current;
        if(gust?.id!==gustId){gustId=gust?.id;gustStart=elapsed;}
        if(!renderer.draw({time:elapsed,rain:e.rain,direct:e.direct,seed,gust:gust?[elapsed-gustStart,gust.duration/1000,gust.direction,gust.strength]:[0,1,0,0]})){status("fallback");stop();return;}
        canvas.dataset.windFrame=String(++frames);status("ready");
      }
      raf=requestAnimationFrame(tick);
    };
    const sync=()=>{
      if(disposed)return;
      if(!allowed()){stop();status("paused");return;}
      if(renderer&&!raf)raf=requestAnimationFrame(tick);
      else if(!renderer&&source)status("fallback");
    };
    syncRef.current=sync;
    const initialize=()=>{
      if(disposed||!source)return;
      renderer?.dispose();renderer=createCanopyWindRenderer(canvas,source);
      if(!renderer)status("fallback");else sync();
    };
    const lost=(event:Event)=>{event.preventDefault();stop();renderer?.dispose();renderer=null;status("fallback");};
    const restored=()=>initialize();
    canvas.addEventListener("webglcontextlost",lost);canvas.addEventListener("webglcontextrestored",restored);
    queries.forEach(q=>q.addEventListener("change",sync));document.addEventListener("visibilitychange",sync);
    status("loading");
    void (async()=>{
      const [image,repair]=await Promise.all([loadImage(url),repairUrl?loadImage(repairUrl):Promise.resolve(null)]);
      if(disposed)return;
      const layer=document.createElement("canvas");layer.width=WIND_RENDER_SIZE.width;layer.height=WIND_RENDER_SIZE.height;
      const ctx=layer.getContext("2d");if(!ctx)throw Error("wind source unavailable");
      ctx.drawImage(image,0,0,layer.width,layer.height);if(repair)ctx.drawImage(repair,0,0,layer.width,layer.height);
      source=layer;initialize();
    })().catch(()=>{if(!disposed)status("fallback");});
    return()=>{
      disposed=true;stop();renderer?.dispose();syncRef.current=null;source=null;
      canvas.removeEventListener("webglcontextlost",lost);canvas.removeEventListener("webglcontextrestored",restored);
      queries.forEach(q=>q.removeEventListener("change",sync));document.removeEventListener("visibilitychange",sync);
    };
  },[url,repairUrl]);
  return <foreignObject x="0" y="0" width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-artwork" aria-hidden="true" pointerEvents="none">
    <canvas ref={host} width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-canvas"/>
  </foreignObject>;
}
