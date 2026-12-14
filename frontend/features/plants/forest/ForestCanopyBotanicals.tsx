import { plantFeedback,type ForestAttention } from "./forest-interaction.js";
import { PLANT_ART_ANCHOR } from "./art-composition.js";
import { canopyPlantLight } from "./canopy-atmosphere.js";
import { useId, type CSSProperties } from "react";
import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import type { PlantingSiteId } from "./composition.js";
import { forestPlantSite } from "./forest-projection.js";
import { selectBotanicalArt,type BotanicalArtVariant } from "./canopy-botanical-contract.js";
import { canopyOcclusion } from "./canopy-occlusion.js";
import { FOREST_VIEW } from "./composition.js";
import { useBotanicalPaint } from "./BotanicalPaint.js";
import { PlantArt } from "./PlantArt.js";

export interface CanopyBotanicalItem {id:string;siteId:PlantingSiteId;form:PlantConfig["form"]}
/** 原画遮挡与视觉装配共用；不渲染业务控件或写入数据。 */
export function ForestCanopyBotanicals({items,environment,occlusion=true,variant="canopy",inAtmosphere=false,review=false,selected=null,attention={}}:{items:readonly CanopyBotanicalItem[];environment:ForestEnvironment;occlusion?:boolean;variant?:BotanicalArtVariant;inAtmosphere?:boolean;review?:boolean;selected?:string|null;attention?:ForestAttention}){
  const samples=items.map(item=>({...item,site:forestPlantSite(item.siteId,"canopy"),...canopyOcclusion(item.siteId),id:item.id})).sort((a,b)=>a.site.y-b.site.y);
  const candidate=useBotanicalPaint(items.length>0&&variant==="canopy","canopy");
  const legacy=useBotanicalPaint(items.length>0&&(variant==="legacy"||candidate.status==="failed"),"legacy");
  const paint=selectBotanicalArt(variant,candidate.status,legacy.status),uid=useId();
  const onPaintError=paint.variant==="canopy"?candidate.fail:legacy.fail;
  const key=(id:string,suffix:string)=>uid+"-"+id+"-"+suffix;
  return <svg className={(review?"forest-botanical-review":"forest-canopy-botanicals")+(inAtmosphere?" forest-botanical-in-atmosphere":"")} width={FOREST_VIEW.width} height={FOREST_VIEW.height} data-botanical-status={paint.status} data-botanical-requested={variant} data-botanical-variant={paint.status==="ready"?paint.variant:"vector"} data-occlusion={occlusion?"leaf":"off"} aria-hidden="true" focusable="false"
    viewBox={"0 0 "+FOREST_VIEW.width+" "+FOREST_VIEW.height} preserveAspectRatio="xMidYMid meet">
    <defs>
      {samples.map(({site,frame,polygons,fadeStart,fadeEnd})=><mask key={site.id} id={key(site.id,"mask")} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse"
        x={frame.x} y={frame.y} width={frame.width} height={frame.height} style={{maskType:"luminance"}}>
        <linearGradient id={key(site.id,"fade")} x1="0" y1="0" x2="0" y2="1">
          <stop offset={fadeStart} stopColor="white"/><stop offset={fadeEnd} stopColor="black"/>
        </linearGradient>
        <rect x={frame.x} y={frame.y} width={frame.width} height={frame.height} fill={"url(#"+key(site.id,"fade")+")"}/>
        {polygons.map((points,i)=><polygon key={i} data-occluding-leaf={site.id} points={points} fill="black"/>)}
      </mask>)}
    </defs>
    {samples.map(({site,form,frame:f,id})=>{
      return <g key={id} data-site-id={site.id} data-plant-material={form==="fern"?"velvet":"botanical"} data-canopy-plant-id={review?undefined:id} className={review?"forest-botanical-sample":"forest-canopy-plant"} mask={occlusion?"url(#"+key(site.id,"mask")+")":undefined}>
        <svg x={f.x} y={f.y} width={f.width} height={f.height} overflow="hidden">
          <g className="canopy-plant-feedback" data-feedback={plantFeedback(id,selected,attention)} style={{transformOrigin:"50% "+PLANT_ART_ANCHOR*100+"%",transformBox:"view-box","--wind-lag-left":Math.round(site.x*.8)+"ms","--wind-lag-right":Math.round((1200-site.x)*.8)+"ms"} as CSSProperties}>
          <g className="forest-presence-plant" data-presence-kind={inAtmosphere?"plant":undefined} data-presence-x={site.x} data-presence-y={site.y-42} style={{transformOrigin:"50% "+PLANT_ART_ANCHOR*100+"%",transformBox:"view-box"}}>
          <g className={inAtmosphere?"forest-rooted-sway":undefined} style={{transformOrigin:"50% "+PLANT_ART_ANCHOR*100+"%",transformBox:"view-box",animationDelay:-(site.x%17)/2+"s",animationDuration:8+(site.x%7)+"s","--sway-angle":(form==="succulent"?1:2.4+environment.rain*1.5)+"deg"} as CSSProperties}>
          <PlantArt form={form} environment={environment} painted={paint.status==="ready"} onPaintError={onPaintError} paintVariant={paint.variant} embedded paintFilter={inAtmosphere?canopyPlantLight(environment,site.x,site.y,form).filter:undefined}/>
          </g>
          </g>
          </g>
        </svg>
      </g>;
    })}
  </svg>;
}
