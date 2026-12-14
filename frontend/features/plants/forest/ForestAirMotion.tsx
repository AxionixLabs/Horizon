import { useId, type CSSProperties } from "react";
import type { ForestEnvironment } from "./environment.js";
import { seeded } from "./optical-depth.js";
import { atmosphericPerspective } from "./atmospheric-perspective.js";
import { canopyAirOptics } from "./canopy-air-optics.js";

/** 空气层按深度共享 16 个微粒，使用软边渐变而非逐帧模糊滤镜。 */
export const AIR_MOTE_BUDGET=16;
const motes=Array.from({length:AIR_MOTE_BUDGET},(_,i)=>{
  const far=i<6;
  return {id:i,far,x:180+seeded(i+3100)*840,y:(far?85:230)+seeded(i+3200)*(far?290:250),
    radius:(far?.65:1.05)+seeded(i+3300)*(far?.9:1.4),
    dx:(seeded(i+3400)<.5?-1:1)*(20+seeded(i+3410)*(far?24:46)),
    dy:-10-seeded(i+3500)*(far?20:36),
    duration:(far?15:9)+seeded(i+3600)*12,delay:-seeded(i+3700)*24,
    curve:8+seeded(i+3800)*17};
});
export function ForestAirMotion({environment:e,depth}:{environment:ForestEnvironment;depth:"back"|"front"}){
  const uid=useId(),air=uid+"-air",ray=uid+"-ray",patch=uid+"-patch";
  const m=canopyAirOptics(e),perspective=atmosphericPerspective(e),far=depth==="back";
  return <g data-air-layer={depth} aria-hidden="true" pointerEvents="none">
    <defs>
      <radialGradient id={air}><stop stopColor={far?e.opening:e.middle} stopOpacity={far?perspective.farCore:perspective.nearCore}/><stop offset=".48" stopColor={e.air} stopOpacity={far?.13:.055}/><stop offset="1" stopColor={e.air} stopOpacity="0"/></radialGradient>
      <radialGradient id={ray} cx=".5" cy=".31" r=".65"><stop stopColor={e.light} stopOpacity=".42"/><stop offset=".28" stopColor={e.light} stopOpacity=".24"/><stop offset=".70" stopColor={e.light} stopOpacity=".055"/><stop offset="1" stopColor={e.light} stopOpacity="0"/></radialGradient>
      <radialGradient id={patch}><stop stopColor={e.light} stopOpacity=".36"/><stop offset=".45" stopColor={e.opening} stopOpacity=".15"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient>
    </defs>
    {far&&<>
      <g className="forest-air-light-intensity" opacity={m.beam} data-air-kind="light">
        <g className="forest-beam-orientation" style={{rotate:m.beamAngle+"deg"}}>
          <g className="forest-air-shafts">
            <ellipse cx="652" cy="172" rx="51" ry="235" fill={"url(#"+ray+")"}/>
            <ellipse cx="751" cy="172" rx="35" ry="213" fill={"url(#"+ray+")"} opacity=".63"/>
          </g>
        </g>
      </g>
      <g className="forest-air-light-intensity" opacity={m.dapple} data-air-kind="dapple"><g className="forest-dapple-wind"><ellipse className="forest-dapple forest-dapple-left" cx="493" cy="345" rx="82" ry="68" fill={"url(#"+patch+")"}/><ellipse className="forest-dapple forest-dapple-right" cx="775" cy="395" rx="77" ry="58" fill={"url(#"+patch+")"}/></g></g>
    </>}
    <g opacity={far?m.farAir:m.nearAir} className="forest-air-intensity" data-perspective-air={far?"far":"near"}><g className="forest-air-gust-coupling">
      {far?<ellipse className="forest-air-drift" cx="630" cy="248" rx="365" ry="100" fill={"url(#"+air+")"}/>:<ellipse className="forest-air-drift forest-air-drift-near" cx="740" cy="410" rx="290" ry="64" fill={"url(#"+air+")"}/>}
    </g></g>
    <g className="forest-air-mote-intensity" opacity={far?m.farMotes:m.nearMotes} data-air-kind="motes" data-mote-depth={far?"far":"near"}>
      {motes.filter(m=>m.far===far).map(m=><g key={m.id} transform={"translate("+m.x+" "+m.y+")"}>
        <g className="forest-presence-particle" data-presence-kind="mote" data-presence-x={m.x} data-presence-y={m.y}>
          <g className="forest-air-mote" style={{animationDuration:m.duration+"s",animationDelay:m.delay+"s","--air-dx":m.dx+"px","--air-dy":m.dy+"px","--air-curve":m.curve+"px"} as CSSProperties}>
            <circle r={m.radius*2.4} fill={e.opening} opacity={far?".08":".13"}/><circle r={m.radius} fill={e.light}/>
          </g>
        </g>
      </g>)}
    </g>
  </g>;
}
