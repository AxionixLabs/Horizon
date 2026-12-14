import { useId,type CSSProperties } from "react";
import type { ForestEnvironment } from "./environment.js";
import { seeded } from "./optical-depth.js";
import { FOREST_EVENT_MAX_PARTICLES,type ForestEvent } from "./forest-events.js";

/** 偶发事件仅为装饰，不生成业务植物或天气记录。 */
export function ForestChanceEvent({event,environment:e}:{event:ForestEvent;environment:ForestEnvironment}){
  const uid=useId(),glow=uid+"-glow";
  if(event.kind==="gust")return null;
  return <g data-forest-event={event.kind} data-event-id={event.id} className="forest-chance-event" style={{"--event-duration":event.duration+"ms"} as CSSProperties} aria-hidden="true" pointerEvents="none">
    <defs><radialGradient id={glow}><stop stopColor={event.kind==="sunbreak"?e.light:"#f7e4a1"} stopOpacity=".75"/><stop offset=".38" stopColor={e.opening} stopOpacity=".24"/><stop offset="1" stopColor={e.opening} stopOpacity="0"/></radialGradient></defs>
    {event.kind==="sunbreak"?<g transform={"translate("+event.x+" "+(event.y-60)+")"} opacity={event.strength*.6}><ellipse className="forest-event-sunbreak" rx="112" ry="184" fill={"url(#"+glow+")"} transform="rotate(-24)"/></g>:
      event.kind==="leaf"?Array.from({length:1+Math.floor(seeded(event.seed)*3)},(_,i)=>{
        const n=event.seed+i*19,x=event.x+(seeded(n+1)-.5)*160,y=event.y-85+seeded(n+2)*55;
        return <g key={i} transform={"translate("+x+" "+y+")"}><g className="forest-event-leaf" style={{"--event-dx":event.direction*(140+seeded(n+3)*110)+"px","--event-dy":150+seeded(n+4)*100+"px","--event-delay":i*.38+"s","--event-spin":event.direction*(125+seeded(n+5)*180)+"deg"} as CSSProperties}>
          <path d="M0 0 Q-7 -8 0 -16 Q10 -11 0 0Z" fill={i%2?e.copper:e.leafTip}/><path d="M0 0 Q1 -7 0 -14" stroke={e.leafShadow} strokeWidth=".7" fill="none"/>
        </g></g>;
      }):Array.from({length:FOREST_EVENT_MAX_PARTICLES},(_,i)=>{
        const n=event.seed+i*23,x=event.x+(seeded(n+1)-.5)*105,y=event.y+(seeded(n+2)-.5)*85;
        return <g key={i} transform={"translate("+x+" "+y+")"}><g className="forest-event-firefly" style={{"--event-dx":(seeded(n+3)-.5)*130+"px","--event-dy":(seeded(n+4)-.5)*90-30+"px","--event-delay":i*.23+"s"} as CSSProperties}><circle r="17" fill={"url(#"+glow+")"}/><circle r={1.3+seeded(n+5)*1.2} fill="#fff4b4"/></g></g>;
      })}
  </g>;
}
