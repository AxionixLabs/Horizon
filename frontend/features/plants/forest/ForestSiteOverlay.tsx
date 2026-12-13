import type { IllustrationSite } from "./illustration-layout.js";
import { FOREST_VIEW, PLANTING_SITES } from "./composition.js";

/** 仅校对共用业务投影，编号不是实际植物或按钮。 */
export function ForestSiteOverlay({sites=PLANTING_SITES}:{sites?:readonly IllustrationSite[]}={}) {
  return <svg className="forest-preview-sites" viewBox={"0 0 " + FOREST_VIEW.width + " " + FOREST_VIEW.height} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    {sites.map((site,index)=><g key={site.id}><ellipse cx={site.x} cy={site.y} rx={site.rx} ry={site.ry} fill="#091c28" fillOpacity=".24" stroke="#f5ebae" strokeDasharray="4 5" strokeWidth="1.5"/><text x={site.x} y={site.y+5} textAnchor="middle" fill="#fff3c5" fontSize="17">{index+1}</text></g>)}
  </svg>;
}
