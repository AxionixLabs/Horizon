import { useId,type CSSProperties } from "react";
import type { ForestEnvironment } from "./environment.js";
import { seeded } from "./optical-depth.js";
import { eventDepthOpacity,type EventDepth } from "./canopy-event-depth.js";
import { FOREST_EVENT_MAX_PARTICLES,type ForestEvent } from "./forest-events.js";

/** 偶发事件仅为装饰，不生成业务植物或天气记录。 */
export function ForestChanceEvent({event,environment:e,depth="near"}:{event:ForestEvent;environment:ForestEnvironment;depth?:EventDepth}){
  const uid=useId(),glow=uid+"-glow";
  if(event.kind==="gust")return null;
  return <g data-forest-event={event.kind} data-event-id={event.id} data-event-depth={depth} opacity={eventDepthOpacity(event,depth)} className="forest-chance-event" style={{"--event-duration":event.duration+"ms"} as CSSProperties} aria-hidden="true" pointerEvents="none">
    <defs><radialGradient id={glow}><stop stopColor={event.kind==="sunbreak"?e.light:"#f7e4a1"} stopOpacity=".75"/><stop offset=".38" stopColor={e.opening} stopOpacity=".24"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient></defs>
    {event.kind==="sunbreak"?<g transform={"translate("+event.x+" "+(event.y-60)+")"} opacity={event.strength*.6}><ellipse className="forest-event-sunbreak" rx="112" ry="184" fill={"url(#"+glow+")"} transform="rotate(-24)"/></g>:
      event.kind==="butterfly"?<g transform={"translate("+(event.direction===1?120:1080)+" "+(170+seeded(event.seed)*170)+")"}>
        <g className="forest-event-butterfly" style={{"--flight-x":event.direction*(700+seeded(event.seed+1)*180)+"px","--flight-rise":-(35+seeded(event.seed+2)*60)+"px","--flight-dip":35+seeded(event.seed+3)*60+"px","--flight-bank":event.direction*(6+seeded(event.seed+4)*8)+"deg","--wing-period":(.11+seeded(event.seed+5)*.12)+"s"} as CSSProperties}>
          <g transform={"scale("+event.direction+" 1)"} stroke={e.leafShadow} strokeWidth=".65">
            <g className="forest-butterfly-wing forest-butterfly-wing-left"><path d="M0 1 C-7 -14 -21 -16 -17 -4 C-15 3 -6 5 0 1Z M0 1 C-8 1 -13 7 -8 11 Q-2 12 0 1Z" fill={e.petalLight}/><path d="M-2 0 Q-9 -5 -15 -8" fill="none" opacity=".55"/></g>
            <g className="forest-butterfly-wing forest-butterfly-wing-right"><path d="M0 1 C7 -14 21 -16 17 -4 C15 3 6 5 0 1Z M0 1 C8 1 13 7 8 11 Q2 12 0 1Z" fill={e.petalLight}/><path d="M2 0 Q9 -5 15 -8" fill="none" opacity=".55"/></g>
            <path d="M0 -7 L0 7 M0 -7 l-3 -4 M0 -7 l3 -4" stroke={e.near} strokeWidth="1.4" fill="none"/>
          </g>
        </g>
      </g>:event.kind==="drip"?Array.from({length:1+Math.floor(seeded(event.seed)*2)},(_,i)=>{
        const tips=[[273,258],[1150,389],[63,212],[1018,415]] as const;
        const tip=tips[(Math.floor(seeded(event.seed+2)*tips.length)+i)%tips.length]!;
        return <g key={i} transform={"translate("+tip[0]+" "+tip[1]+")"}><g className="forest-event-drip" style={{"--event-delay":i*.7+"s","--drop-distance":(85+seeded(event.seed+i+9)*90)+"px"} as CSSProperties}><path d="M0 -6 Q-4 0 -2 3 Q0 6 2 3 Q4 0 0 -6Z" fill={e.opening} opacity=".8"/><path d="M-1 -1 L-1 2" stroke="#e8f5ef" strokeWidth=".7"/></g></g>;
      }):event.kind==="leaf"?Array.from({length:1+Math.floor(seeded(event.seed)*3)},(_,i)=>{
        const n=event.seed+i*19,x=event.x+(seeded(n+1)-.5)*160,y=event.y-85+seeded(n+2)*55;
        return <g key={i} transform={"translate("+x+" "+y+")"}><g className="forest-event-leaf" style={{"--event-dx":event.direction*(140+seeded(n+3)*110)+"px","--event-dy":150+seeded(n+4)*100+"px","--event-delay":i*.38+"s","--event-spin":event.direction*(125+seeded(n+5)*180)+"deg","--leaf-wander":(25+seeded(n+6)*44)*event.direction+"px","--leaf-scale":.65+seeded(n+7)*.35} as CSSProperties}>
          <path d="M0 0 Q-7 -8 0 -16 Q10 -11 0 0Z" fill={i%2?e.copper:e.leafTip}/><path d="M0 0 Q1 -7 0 -14" stroke={e.leafShadow} strokeWidth=".7" fill="none"/>
        </g></g>;
      }):Array.from({length:FOREST_EVENT_MAX_PARTICLES},(_,i)=>{
        const n=event.seed+i*23,x=event.x+(seeded(n+1)-.5)*105,y=event.y+(seeded(n+2)-.5)*85;
        return <g key={i} transform={"translate("+x+" "+y+")"}><g className="forest-event-firefly" style={{"--event-dx":(seeded(n+3)-.5)*130+"px","--event-dy":(seeded(n+4)-.5)*90-30+"px","--event-delay":i*.23+"s"} as CSSProperties}><circle r="17" fill={"url(#"+glow+")"}/><circle r={1.3+seeded(n+5)*1.2} fill="#fff4b4"/></g></g>;
      })}
  </g>;
}
