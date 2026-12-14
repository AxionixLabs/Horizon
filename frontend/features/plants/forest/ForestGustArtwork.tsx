import { useId,type CSSProperties } from "react";
import { CANOPY_ART,CANOPY_SITES } from "./illustration-layout.js";
import type { ForestEvent } from "./forest-events.js";

/** 锁定原画像素的柔边局部采样，中央光廊与根部保持稳定。 */
export const GUST_REGIONS=[
  {id:"left-leaf",x:135,y:235,rx:178,ry:110,rootY:343,angle:2.5},
  {id:"right-leaf",x:1088,y:395,rx:112,ry:100,rootY:495,angle:2.2},
  {id:"left-crown",x:251,y:55,rx:173,ry:54,rootY:2,angle:1.5},
  {id:"right-crown",x:881,y:62,rx:190,ry:62,rootY:3,angle:1.6},
  {id:"front-fern",x:155,y:516,rx:125,ry:72,rootY:588,angle:2.0},
] as const;
export function supportsGustArtwork(blob:string|undefined){return blob===CANOPY_ART.gitBlob;}
export function ForestGustArtwork({event,sourceId}:{event:ForestEvent;sourceId:string}){
  const uid=useId();
  return <g data-forest-gust={event.id} className="forest-gust-art" aria-hidden="true" pointerEvents="none">
    <defs>
      {GUST_REGIONS.map(r=><g key={r.id}>
        <radialGradient id={uid+"-gradient-"+r.id}><stop stopColor="white"/><stop offset=".48" stopColor="white"/><stop offset="1" stopColor="black"/></radialGradient>
        <mask id={uid+"-mask-"+r.id} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="1200" height="600" style={{maskType:"luminance"}}>
          <ellipse cx={r.x} cy={r.y} rx={r.rx} ry={r.ry} fill={"url(#"+uid+"-gradient-"+r.id+")"}/>
          {CANOPY_SITES.map(s=><ellipse key={s.id} cx={s.x} cy={s.y} rx={s.rx+20} ry={s.ry+28} fill="black"/>)}
        </mask>
      </g>)}
    </defs>
    {GUST_REGIONS.map(r=><g key={r.id} mask={"url(#"+uid+"-mask-"+r.id+")"}>
      <g className="forest-gust-patch" style={{transformOrigin:r.x+"px "+r.rootY+"px",transformBox:"view-box","--gust-angle":event.direction*r.angle*event.strength+"deg","--gust-delay":Math.round((event.direction===1?r.x:1200-r.x)*.8)+"ms","--event-duration":Math.round(event.duration*.78)+"ms"} as CSSProperties}>
        <use href={"#"+sourceId}/>
      </g>
    </g>)}
  </g>;
}
