import { refineOrganicTexture } from "./organic-texture.js";
import { ForestDewLayer } from "./ForestDewLayer.js";
import { DEW_ANCHORS,approachDew,dewOpacity,createDewProjection,dripAnchors } from "./dew-optics.js";
import { useEffect,useRef } from "react";
import { approachLeafClimate,type LeafClimate } from "./leaf-surface.js";
import { advanceWindClock,approachWindClimate } from "./wind-temporal.js";
import { WIND_FRAME_MS,WIND_RENDER_SIZE } from "./canopy-wind-field.js";
import { createCpuCanopyWindRenderer,CPU_WIND_FRAME_MS } from "./canopy-wind-cpu.js";
import { createCanopyWindRenderer } from "./canopy-wind-renderer.js";
import type { ForestEnvironment } from "./environment.js";
import type { ForestEvent } from "./forest-events.js";

type Renderer=NonNullable<ReturnType<typeof createCanopyWindRenderer>>;
type State="loading"|"paused"|"ready"|"cpu"|"fallback";
function loadImage(url:string,signal:AbortSignal){
  return new Promise<HTMLImageElement>((resolve,reject)=>{
    const image=new Image();let settled=false;
    const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener("abort",abort);if(error){image.removeAttribute("src");reject(error);}else resolve(image);};
    const abort=()=>finish(new Error("wind artwork cancelled"));
    const timer=setTimeout(()=>finish(new Error("wind artwork timeout")),8000);
    if(signal.aborted){abort();return;}
    signal.addEventListener("abort",abort,{once:true});image.src=url;
    void image.decode().then(()=>{
      if(image.naturalWidth!==WIND_RENDER_SIZE.width||image.naturalHeight!==WIND_RENDER_SIZE.height)finish(new Error("wind artwork size mismatch"));else finish();
    },()=>finish(new Error("wind artwork decode failed")));
  });
}
/** 仅在可见且允许动态时分配 GPU；纹理替换不影响业务层，所有失败保留原画。 */
export function ForestWindArtwork({url,repairUrl,active,environment,gust,drip}:{url:string;repairUrl?:string;active:boolean;environment:ForestEnvironment;gust:ForestEvent|null;drip?:ForestEvent|null}){
  const host=useRef<HTMLCanvasElement>(null),cpuHost=useRef<HTMLCanvasElement>(null),dewHost=useRef<SVGGElement>(null),current=useRef({active,environment,gust,drip}),syncRef=useRef<(()=>void)|null>(null);
  useEffect(()=>{current.current={active,environment,gust,drip};syncRef.current?.();},[active,environment,gust,drip]);
  useEffect(()=>{
    const canvas=host.current,cpuCanvas=cpuHost.current;if(!canvas||!cpuCanvas)return;
    const queries=["(prefers-reduced-motion: reduce)","(prefers-contrast: more)","(forced-colors: active)"].map(q=>window.matchMedia(q));
    const seed=Math.random()*Math.PI*2,loads=new AbortController();
    let disposed=false,renderer:Renderer|null=null,source:HTMLCanvasElement|null=null,raf=0,last:number|null=null,deadline:number|null=null,elapsed=0,blend=0,gustStart=0,gustId:number|undefined,frames=0;
    let loading=false,attempted=false,lostContext=false,failureReason:string|null=null,backend:"gpu"|"cpu"="gpu";
    let cpuReason:string|undefined;
    let rain=current.current.environment.rain;
    let surface:LeafClimate=current.current.environment;
    let moisture=rain>=.1?1:0,lastDrip:number|undefined;
    const consumed=new Set<string>();
    const status=(value:State,reason?:string)=>{
      if(canvas.dataset.windRenderer!==value)canvas.dataset.windRenderer=value;
      if(reason){if(canvas.dataset.windFailure!==reason)canvas.dataset.windFailure=reason;}else if(canvas.dataset.windFailure!==undefined)delete canvas.dataset.windFailure;
    };
    const stop=()=>{if(raf)cancelAnimationFrame(raf);raf=0;last=null;deadline=null;blend=0;gustId=undefined;};
    const allowed=()=>current.current.active&&!document.hidden&&!queries.some(q=>q.matches);
    const release=()=>{renderer?.dispose();renderer=null;};
    const fallback=(reason:string)=>{stop();release();failureReason=reason;status("fallback",reason);};
    const tick=(now:number)=>{
      raf=0;
      if(disposed||!renderer||!allowed()){sync();return;}
      const step=advanceWindClock(now,last,deadline,backend==="gpu"?WIND_FRAME_MS:CPU_WIND_FRAME_MS);
      if(step){
        const delta=step.delta;last=now;deadline=step.deadline;
        elapsed+=delta;blend=Math.min(1,blend+delta/.65);
        const {environment:e,gust,drip}=current.current;
        rain=approachWindClimate(rain,e.rain,delta);surface=approachLeafClimate(surface,e,delta);
        if(gust?.id!==gustId){gustId=gust?.id;gustStart=elapsed;}
        const frame={time:elapsed,rain,seed,blend,surface,gust:(gust?[elapsed-gustStart,gust.duration/1000,gust.direction,gust.strength]:[0,1,0,0]) as readonly [number,number,number,number]};
        try{
          if(!renderer.draw(frame)){recoverDraw();return;}
        }catch{recoverDraw();return;}
        moisture=approachDew(moisture,e.rain,delta);
        if(e.rain>=.1){consumed.clear();lastDrip=undefined;}
        if(drip&&drip.id!==lastDrip){lastDrip=drip.id;for(const anchor of dripAnchors(drip))consumed.add(anchor.id);}
        const layer=dewHost.current;
        if(layer)layer.toggleAttribute("data-dew-visible",moisture>.06);
        if(layer&&(moisture>.06||drip)){
          let project:ReturnType<typeof createDewProjection>|undefined;
          const opacity=(dewOpacity(moisture,surface.daylight)*blend).toFixed(3);
          for(const anchor of DEW_ANCHORS){
            const attached=layer.querySelector<SVGGElement>(`[data-dew-anchor="${anchor.id}"]`);
            const release=drip?layer.querySelector<SVGGElement>(`[data-dew-release="${anchor.id}"]:not([data-dew-positioned])`):null;
            const visible=moisture>.06&&!consumed.has(anchor.id);
            const targetOpacity=visible?opacity:"0";
            if(attached&&attached.getAttribute("opacity")!==targetOpacity)attached.setAttribute("opacity",targetOpacity);
            if(!visible&&!release)continue;
            project??=createDewProjection(frame);
            const point=project(anchor),transform="translate("+point.x.toFixed(3)+" "+point.y.toFixed(3)+")";
            if(visible&&attached&&attached.getAttribute("transform")!==transform)attached.setAttribute("transform",transform);
            if(release){release.setAttribute("transform",transform);release.setAttribute("data-dew-positioned","true");}
          }
        }
        canvas.dataset.windFrame=String(++frames);status(backend==="gpu"?"ready":"cpu",cpuReason);
      }
      raf=requestAnimationFrame(tick);
    };
    const startCPU=(reason:string)=>{
      if(!source||!allowed())return;
      release();backend="cpu";cpuReason=reason;
      renderer=createCpuCanopyWindRenderer(cpuCanvas,source);
      if(!renderer)fallback("cpu-unavailable");
    };
    const recoverDraw=()=>{
      if(backend==="cpu"){fallback("cpu-draw");return;}
      stop();startCPU("gpu-draw");sync();
    };
    const initialize=()=>{
      if(disposed||!source||attempted||!allowed())return;
      attempted=true;
      if(!lostContext){try{renderer=createCanopyWindRenderer(canvas,source);}catch{renderer=null;}}
      if(renderer){backend="gpu";cpuReason=undefined;}else startCPU(lostContext?"context-lost":"gpu-unavailable");
    };
    const prepare=()=>{
      if(loading||source||failureReason)return;
      loading=true;status("loading");
      void (async()=>{
        const [image,repair]=await Promise.all([loadImage(url,loads.signal),repairUrl?loadImage(repairUrl,loads.signal):Promise.resolve(null)]);
        if(disposed)return;
        const layer=document.createElement("canvas");layer.width=WIND_RENDER_SIZE.width;layer.height=WIND_RENDER_SIZE.height;
        const ctx=layer.getContext("2d");if(!ctx)throw Error("wind source unavailable");
        ctx.drawImage(image,0,0,layer.width,layer.height);if(repair)ctx.drawImage(repair,0,0,layer.width,layer.height);
        // 同一份源纹理供 CPU/GPU 使用；增强失败不影响原画风动。
        try{const texture=ctx.getImageData(0,0,layer.width,layer.height);refineOrganicTexture(texture.data);ctx.putImageData(texture,0,0);}catch{/* 保留未增强原画 */}
        source=layer;loading=false;sync();
      })().catch(()=>{loads.abort();if(!disposed){loading=false;fallback("artwork");}});
    };
    const sync=()=>{
      if(disposed)return;
      if(!allowed()){stop();status("paused");return;}
      if(failureReason){status("fallback",failureReason);return;}
      if(!source){prepare();return;}
      initialize();
      if(renderer&&!raf)raf=requestAnimationFrame(tick);
    };
    syncRef.current=sync;
    const lost=(event:Event)=>{event.preventDefault();lostContext=true;if(backend==="gpu"){stop();release();attempted=false;status("loading");sync();}};
    const restored=()=>{lostContext=false;if(backend==="cpu"||failureReason){stop();release();failureReason=null;attempted=false;status("loading");sync();}};
    canvas.addEventListener("webglcontextlost",lost);canvas.addEventListener("webglcontextrestored",restored);
    queries.forEach(q=>q.addEventListener("change",sync));document.addEventListener("visibilitychange",sync);
    delete canvas.dataset.windFrame;status("paused");sync();
    return()=>{
      disposed=true;loads.abort();stop();release();syncRef.current=null;source=null;
      canvas.removeEventListener("webglcontextlost",lost);canvas.removeEventListener("webglcontextrestored",restored);
      queries.forEach(q=>q.removeEventListener("change",sync));document.removeEventListener("visibilitychange",sync);
    };
  },[url,repairUrl]);
  return <><foreignObject x="0" y="0" width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-artwork" aria-hidden="true" pointerEvents="none">
    <canvas ref={host} width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-canvas"/>
    <canvas ref={cpuHost} width={WIND_RENDER_SIZE.width} height={WIND_RENDER_SIZE.height} className="forest-wind-cpu-canvas"/>
  </foreignObject><ForestDewLayer layerRef={dewHost} environment={environment} drip={drip}/></>;
}
