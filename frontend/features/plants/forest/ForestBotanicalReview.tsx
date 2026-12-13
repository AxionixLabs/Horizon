import { useId } from "react";
import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import { CANOPY_SITES } from "./illustration-layout.js";
import { embeddedPlantFrame } from "./illustration-botanical.js";
import { canopyOcclusion } from "./canopy-occlusion.js";
import { FOREST_VIEW } from "./composition.js";
import { useBotanicalPaint } from "./BotanicalPaint.js";
import { PlantArt } from "./PlantArt.js";

const forms:readonly PlantConfig["form"][]=["fern","broadleaf","flower","other","broadleaf","succulent"];
const samples=CANOPY_SITES.map((site,i)=>({site,form:forms[i]!,...canopyOcclusion(site.id)})).sort((a,b)=>a.site.y-b.site.y);
/** 非业务样本。遮挡只从植株图形扣除，直接露出同一背景，避免重复原画、色差及假土壤。 */
export function ForestBotanicalReview({environment,occlusion=true}:{environment:ForestEnvironment;occlusion?:boolean}){
  const paint=useBotanicalPaint(true),uid=useId();
  const key=(id:string,suffix:string)=>uid+"-"+id+"-"+suffix;
  return <svg className="forest-botanical-review" data-botanical-status={paint.status} data-occlusion={occlusion?"leaf":"off"} aria-hidden="true" focusable="false"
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
    {samples.map(({site,form})=>{
      const f=embeddedPlantFrame(site);
      return <g key={site.id} data-site-id={site.id} className="forest-botanical-sample" mask={occlusion?"url(#"+key(site.id,"mask")+")":undefined}>
        <svg x={f.x} y={f.y} width={f.width} height={f.height} overflow="hidden">
          <PlantArt form={form} environment={environment} painted={paint.status==="ready"} onPaintError={paint.fail} embedded/>
        </svg>
      </g>;
    })}
  </svg>;
}
