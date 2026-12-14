import { useId,type ReactNode } from "react";
import { EVENT_TRUNKS,EVENT_LEAF_EDGES } from "./canopy-event-depth.js";
/** 黑色仅在遮罩内消隐，绝不在原画上绘制黑色树干。 */
export function ForestEventOcclusion({children}:{children:ReactNode}){
  const id=useId()+"-event-depth";
  return <g data-event-occlusion="calibrated" pointerEvents="none">
    <defs><mask id={id} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="1200" height="600" style={{maskType:"luminance"}}>
      <rect width="1200" height="600" fill="white"/>
      {EVENT_TRUNKS.map((points,i)=><polygon key={"trunk-"+i} data-event-trunk={i} points={points.map(p=>p.join(",")).join(" ")} fill="black"/>)}
      {EVENT_LEAF_EDGES.map((points,i)=><polygon key={"leaf-"+i} data-event-leaf-edge={i} points={points.map(p=>p.join(",")).join(" ")} fill="black"/>)}
    </mask></defs>
    <g mask={"url(#"+id+")"}>{children}</g>
  </g>;
}
