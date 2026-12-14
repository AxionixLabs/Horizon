import { useId, type CSSProperties } from "react";
import type { ForestEnvironment } from "./environment.js";
import { seeded } from "./optical-depth.js";

/** 独立的装饰空气层：无业务数据、无 JS 帧循环，不移动原画、根部或命中区。 */
export const AIR_MOTE_BUDGET=16;
const motes=Array.from({length:AIR_MOTE_BUDGET},(_,i)=>({
  x:180+seeded(i+3100)*840,y:85+seeded(i+3200)*390,
  radius:1.1+seeded(i+3300)*1.6,
  dx:28+seeded(i+3400)*44,dy:-12-seeded(i+3500)*26,
  duration:9+seeded(i+3600)*12,delay:-seeded(i+3700)*20,
}));
export function ForestAirMotion({environment:e,depth}:{environment:ForestEnvironment;depth:"back"|"front"}){
  const uid=useId(),air=uid+"-air",ray=uid+"-ray";
  const airOpacity=.25+e.fog*.30;
  const moteOpacity=(.24+.42*e.daylight)*(1-e.rain*.65);
  const beamOpacity=e.direct*.48+e.warmGlow*.16;
  return <g data-air-layer={depth} aria-hidden="true" pointerEvents="none">
    <defs>
      <radialGradient id={air}><stop stopColor={e.opening} stopOpacity=".30"/><stop offset=".48" stopColor={e.air} stopOpacity=".12"/><stop offset="1" stopColor={e.air} stopOpacity="0"/></radialGradient>
      <linearGradient id={ray} x1="0" y1="0" x2=".55" y2="1"><stop stopColor={e.light} stopOpacity=".40"/><stop offset=".55" stopColor={e.light} stopOpacity=".13"/><stop offset="1" stopColor={e.light} stopOpacity="0"/></linearGradient>
    </defs>
    {depth==="back"?<>
      <g className="forest-air-light-intensity" opacity={beamOpacity} data-air-kind="light"><g className="forest-air-shafts">
        <path d="M470 -25 L525 -25 L810 390 L680 400Z" fill={"url(#"+ray+")"}/>
        <path d="M655 -25 L683 -25 L1000 350 L913 360Z" fill={"url(#"+ray+")"} opacity=".55"/>
      </g></g>
      <g className="forest-air-light-intensity" opacity={e.direct*.16} data-air-kind="dapple"><g className="forest-dapple-wind"><ellipse className="forest-dapple forest-dapple-left" cx="493" cy="345" rx="82" ry="68" fill={"url(#"+air+")"}/><ellipse className="forest-dapple forest-dapple-right" cx="775" cy="395" rx="77" ry="58" fill={"url(#"+air+")"}/></g></g>
      <g opacity={airOpacity} className="forest-air-gust-coupling"><ellipse className="forest-air-drift" cx="490" cy="255" rx="365" ry="112" fill={"url(#"+air+")"}/></g>
    </>:<>
      <g opacity={airOpacity*.72} className="forest-air-gust-coupling"><ellipse className="forest-air-drift forest-air-drift-near" cx="740" cy="415" rx="395" ry="108" fill={"url(#"+air+")"}/></g>
      <g className="forest-air-mote-intensity" opacity={moteOpacity} data-air-kind="motes">{motes.map((m,i)=><g key={i} transform={"translate("+m.x+" "+m.y+")"}>
        <g className="forest-presence-particle" data-presence-kind="mote" data-presence-x={m.x} data-presence-y={m.y}>
        <g className="forest-air-mote" style={{animationDuration:m.duration+"s",animationDelay:m.delay+"s","--air-dx":m.dx+"px","--air-dy":m.dy+"px"} as CSSProperties}>
          <circle r={m.radius*2.4} fill={e.opening} opacity=".13"/><circle r={m.radius} fill={e.light}/>
        </g>
        </g>
      </g>)}</g>
    </>}
  </g>;
}
