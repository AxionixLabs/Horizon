import { useId,type RefObject,type CSSProperties } from "react";
import { DEW_ANCHORS,dripAnchors,type DewAnchor } from "./dew-optics.js";
import type { ForestEnvironment } from "./environment.js";
import type { ForestEvent } from "./forest-events.js";
import { seeded } from "./optical-depth.js";

function DewGlass({id,anchor,environment:e}:{id:string;anchor:DewAnchor;environment:ForestEnvironment}){
  const {rx,ry}=anchor;
  return <>
    <ellipse cy={ry*.45} rx={rx*.86} ry={ry*.72} fill={e.near} opacity=".34"/>
    <ellipse rx={rx} ry={ry} fill={"url(#"+id+")"} stroke={e.opening} strokeWidth=".36" strokeOpacity=".62"/>
    <path d={"M"+(-rx*.64)+" "+(ry*.35)+" Q0 "+(ry*.93)+" "+rx*.63+" "+(ry*.28)} fill="none" stroke={e.opening} strokeWidth=".55" opacity=".68"/>
    <ellipse cx={-rx*.33} cy={-ry*.42} rx={rx*.39} ry={ry*.17} fill={e.light} opacity=".82"/>
  </>;
}
/** 四个固定附着点与现有滴水事件共用一套材质；不启动独立动画时钟。 */
export function ForestDewLayer({layerRef,environment:e,drip}:{layerRef:RefObject<SVGGElement|null>;environment:ForestEnvironment;drip?:ForestEvent|null}){
  const uid=useId()+"-dew";
  const drops=drip?dripAnchors(drip):[];
  return <g ref={layerRef} className="forest-dew-layer" aria-hidden="true" pointerEvents="none">
    <defs><radialGradient id={uid} cx=".38" cy=".28" r=".76">
      <stop stopColor={e.opening} stopOpacity=".24"/><stop offset=".42" stopColor={e.air} stopOpacity=".08"/><stop offset=".79" stopColor={e.near} stopOpacity=".36"/><stop offset="1" stopColor={e.opening} stopOpacity=".52"/>
    </radialGradient></defs>
    {DEW_ANCHORS.map(anchor=><g key={anchor.id} data-dew-anchor={anchor.id} transform={"translate("+anchor.x+" "+anchor.y+")"} opacity="0">
      <DewGlass id={uid} anchor={anchor} environment={e}/>
    </g>)}
    {drip&&<g key={drip.id} className="forest-chance-event" data-forest-event="drip" data-event-id={drip.id} data-event-depth="near" style={{"--event-duration":drip.duration+"ms"} as CSSProperties}>
      {drops.map((anchor,i)=><g key={anchor.id} data-dew-release={anchor.id} transform={"translate("+anchor.x+" "+anchor.y+")"}>
        <g className="forest-event-drip forest-dew-fall" style={{"--event-delay":i*.7+"s","--drop-distance":85+seeded(drip.seed+i+9)*90+"px"} as CSSProperties}><DewGlass id={uid} anchor={anchor} environment={e}/></g>
      </g>)}
    </g>}
  </g>;
}
