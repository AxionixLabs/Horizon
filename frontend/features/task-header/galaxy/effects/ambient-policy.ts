import { beltOrbit } from "./asteroid-belt.js";
import type { CosmicEventKind, EventSource } from "./event-director.js";

export type AmbientKind = Exclude<CosmicEventKind,"storm"|"comet">;
export interface AmbientCandidate { kind: AmbientKind; weight: number; bodyId?: string }
export function ambientCandidates(source:EventSource,previous?:CosmicEventKind):AmbientCandidate[] {
  const candidates:AmbientCandidate[]=[{kind:"flare",weight:source.id==="app"?5:source.id==="web"?3:1},{kind:"dust",weight:source.id==="app"?1:3}];
  const rings=source.bodies.filter(body=>body.hasRing),verdant=source.bodies.filter(body=>body.material==="verdant");
  for(const body of rings)candidates.push({kind:"spokes",weight:4/rings.length,bodyId:body.id});
  for(const body of rings)candidates.push({kind:"glint",weight:4/rings.length,bodyId:body.id});
  const oceans = source.bodies.filter(body => !body.hasLogo && (body.ocean || body.material === "verdant"));
  for (const body of oceans) candidates.push({ kind: "clouds", weight: 3 / oceans.length, bodyId: body.id });
  const visitors = source.bodies.filter(body => body.pendingSignatureCount === 0);
  for (const body of visitors) candidates.push({ kind: "probe", weight: .7 / visitors.length, bodyId: body.id });
  for(const body of verdant)candidates.push({kind:"meteor",weight:4/verdant.length,bodyId:body.id},{kind:"lightning",weight:3/verdant.length,bodyId:body.id});
  if((source.id==="web"||source.id==="productivity")&&beltOrbit(source.orbits??[]).center)candidates.push({kind:"collision",weight:1.2});
  return candidates.filter(candidate=>candidate.kind!==previous);
}
export function weightedCandidate(candidates:readonly AmbientCandidate[],random:number) {
  let cursor=Math.max(0,Math.min(.999999,random))*candidates.reduce((sum,item)=>sum+item.weight,0);
  for(const candidate of candidates){cursor-=candidate.weight;if(cursor<0)return candidate;}
  return candidates.at(-1);
}
export const AMBIENT_DURATION:Record<AmbientKind,readonly[number,number]>={flare:[4,7],dust:[4,7],spokes:[9,15],meteor:[3.5,5],lightning:[3,4.5],collision:[4,6],glint:[3,5],clouds:[18,28],probe:[10,16]};
