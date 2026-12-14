import { useId, type ReactNode, type CSSProperties } from "react";
import { CANOPY_LIGHT_REPAIR,supportsCanopyLightRepair } from "./canopy-light-repair.js";
import { usePaintResources } from "./use-paint-resources.js";
import { groundWetOpacity } from "./material-harmony.js";
import { perspectiveGradientTransform } from "./atmospheric-perspective.js";
import { chromaticDepth,type DepthStop } from "./chromatic-depth.js";
import { canopyAtmosphere } from "./canopy-atmosphere.js";
import { FOREST_VIEW } from "./composition.js";
import type { ForestEnvironment } from "./environment.js";
import { ForestFireflies } from "./ForestFireflies.js";
import { useForestEvents } from "./use-forest-events.js";
import { ForestEventOcclusion } from "./ForestEventOcclusion.js";
import { eventDepth,supportsEventDepth } from "./canopy-event-depth.js";
import { ForestChanceEvent } from "./ForestChanceEvent.js";
import { ForestWindArtwork } from "./ForestWindArtwork.js";
import { supportsCanopyWind } from "./canopy-wind-field.js";
import { ForestAirMotion } from "./ForestAirMotion.js";
import { ForestRain } from "./ForestRain.js";
import { useForestPresence } from "./use-forest-presence.js";
import { useForestActivity } from "./use-forest-activity.js";
import { illustrationLighting } from "./illustration-lighting.js";
import "./forest-scene.css";

const repairUrl=new URL("./paint/enchanted/canopy-light-repair.webp",import.meta.url).href;
const repairResources=[{url:repairUrl,width:CANOPY_LIGHT_REPAIR.width,height:CANOPY_LIGHT_REPAIR.height}] as const;
function DepthStops({stops}:{stops:readonly DepthStop[]}){return <>{stops.map(s=><stop key={s.offset} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity}/>)}</>;}

/** 共享业务与开发预览：空间照明与真实粒子层，不把固定插画光斑当成实时天气。 */
export function ForestIllustrationMotion({url,environment:e,onError,canopy=false,botanical,sourceBlob}:{url:string;environment:ForestEnvironment;onError:()=>void;canopy?:boolean;botanical?:ReactNode;sourceBlob?:string}){
  const {host,active}=useForestActivity();
  useForestPresence(host,active);
  const event=useForestEvents(active,e);
  const gust=event?.kind==="gust"?event:null;
  const depth=event&&!gust&&canopy&&supportsEventDepth(sourceBlob)?eventDepth(event):"near";
  const repairEnabled=canopy&&supportsCanopyLightRepair(sourceBlob);
  const repair=usePaintResources(repairResources,repairEnabled);
  const repairReady=repairEnabled&&repair.status==="ready";
  // 等待可选修复素材结算，避免先启动裸原画风场、随后立即重建纹理与时间轴。
  const windReady=!repairEnabled||repair.status!=="loading";
  const windSupported=canopy&&windReady&&supportsCanopyWind(sourceBlob);
  const drip=windSupported&&event?.kind==="drip"?event:null;
  const visitor=event&&!gust&&!drip&&<ForestChanceEvent key={event.id} event={event} environment={e} depth={depth}/>;
  const id=useId(),key=(name:string)=>id+"-"+name,fill=(name:string)=>"url(#"+key(name)+")";
  const m=illustrationLighting(e),field=canopyAtmosphere(e),chroma=chromaticDepth(e),{width,height}=FOREST_VIEW;
  return <svg ref={host} className="plant-forest-scene forest-illustration-motion" data-artwork="illustration-experiment" data-light-field={canopy?"canopy":"legacy"} data-light-repair={repairEnabled?repair.status:"not-applicable"}
    data-material-harmony={canopy?"balanced":"legacy"} data-light-adaptation={canopy?"bounded":"legacy"} data-chromatic-depth={canopy?"spatial":"legacy"} data-paused={!active} data-living-event={event?.kind??"rest"} style={{"--event-wind":gust?gust.direction*gust.strength*2+"deg":"0deg","--event-air-shift":gust?gust.direction*gust.strength*22+"px":"0px","--wind-from-left":gust?.direction===-1?0:1,"--wind-from-right":gust?.direction===-1?1:0} as CSSProperties} data-firefly-active={m.firefly>.005} data-rain-active={m.rain>.005} data-wetting={m.rain>0}
    viewBox={"0 0 "+width+" "+height} preserveAspectRatio="xMidYMid meet" role="img" aria-label={"植间来信 · 动态森林"+(repairReady?" · 局部光斑已修复":repairEnabled?" · 使用原画光点":"")}>
    <defs>
      {canopy?<>
        {(["shade","warm","air"] as const).map(name=>{const layer=chroma[name];return <radialGradient key={name} id={key(name==="shade"?"canopy":name)} data-chromatic-gradient={name} cx={layer.cx} cy={layer.cy} r={layer.r} gradientTransform={name==="air"?perspectiveGradientTransform(chroma.air):undefined}><DepthStops stops={layer.stops}/></radialGradient>;})}
        <linearGradient id={key("ground")} data-chromatic-gradient="ground" x1="0" y1="0" x2="0" y2="1"><DepthStops stops={chroma.ground.stops}/></linearGradient>
      </>:<>
        <radialGradient id={key("canopy")} cx=".56" cy=".45" r=".76">
          <stop stopColor="#0b203b" stopOpacity={m.openingShade}/>
          <stop offset=".64" stopColor="#081c35" stopOpacity={m.canopyShade*.62}/>
          <stop offset="1" stopColor="#071523" stopOpacity={m.canopyShade}/>
        </radialGradient>
        <radialGradient id={key("warm")} cx={m.warmX} cy=".25" r=".54">
          <stop stopColor="#ffe2b1" stopOpacity={m.warmLight}/><stop offset=".43" stopColor="#e0adc1" stopOpacity={m.warmLight*.46}/><stop offset="1" stopColor="#d5bac7" stopOpacity="0"/>
        </radialGradient>
        <radialGradient id={key("air")} cx=".57" cy=".56" r=".53">
          <stop stopColor={e.air} stopOpacity={m.airOpacity}/><stop offset=".6" stopColor={e.opening} stopOpacity={m.airOpacity*.45}/><stop offset="1" stopColor={e.air} stopOpacity="0"/>
        </radialGradient>
        <linearGradient id={key("ground")} x1="0" y1="0" x2="0" y2="1">
          <stop offset=".49" stopColor={e.leafLight} stopOpacity="0"/><stop offset="1" stopColor={e.leafLight} stopOpacity={m.groundOpacity}/>
        </linearGradient>
      </>}
      <radialGradient id={key("wet")} cx=".57" cy=".86" r=".38">
        <stop stopColor={canopy?e.soilLight:"#c4e7e9"}/><stop offset="1" stopColor={canopy?e.air:"#b2ced5"} stopOpacity="0"/>
      </radialGradient>
      <radialGradient id={key("light")}><stop stopColor="#fff3ae" stopOpacity=".5"/><stop offset="1" stopColor="#eedb8e" stopOpacity="0"/></radialGradient>
    </defs>
    {/* 原画与透明修复先合成，再统一曝光；不分别滤镜，防止局部色差。 */}
    <g className="forest-illustration-exposure" style={{filter:canopy?field.backgroundFilter:"brightness("+m.exposure+") saturate("+m.saturation+")"}}>
      <g>
        <image href={url} width={width} height={height} preserveAspectRatio="none" onError={onError}/>
        {repairReady&&<image data-canopy-light-repair="true" href={repairUrl} width={width} height={height} preserveAspectRatio="none" onError={repair.fail}/>}
      </g>
      {windSupported&&<ForestWindArtwork url={url} repairUrl={repairReady?repairUrl:undefined} active={active} environment={e} gust={gust} drip={drip}/> }
    </g>
    <ForestAirMotion environment={e} depth="back"/>
    {depth==="middle"&&event&&(event.kind==="sunbreak"?visitor:<ForestEventOcclusion>{visitor}</ForestEventOcclusion>)}
    {canopy&&<><ForestFireflies depth="far" intensity={m.firefly} glow={fill("light")}/>{botanical&&<g data-atmosphere-layer="botanical">{botanical}</g>}</>}
    <rect width={width} height={height} fill={fill("canopy")}/>
    <rect width={width} height={height} fill={fill("warm")}/>
    <rect width={width} height={height} fill={fill("air")}/>
    <rect width={width} height={height} fill={fill("ground")} style={canopy?undefined:{filter:"hue-rotate("+m.groundHue+"deg)"}}/>
    {!canopy&&<ForestFireflies depth="far" intensity={m.firefly} glow={fill("light")}/>}
    <rect className="plant-forest-wet" width={width} height={height} fill={fill("wet")} opacity={canopy?groundWetOpacity(e):m.wetOpacity}/>
    <ForestAirMotion environment={e} depth="front"/>
    <ForestFireflies depth="near" intensity={m.firefly} glow={fill("light")}/>
    <ForestRain intensity={m.rain}/>
    {depth==="near"&&visitor}
  </svg>;
}
