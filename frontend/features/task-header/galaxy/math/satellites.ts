import { dot, planetShadow, type Vector3 } from "./celestial-light.js";
import type { createProjection } from "./geometry.js";

export function satelliteGeometry(project: ReturnType<typeof createProjection>, light: Vector3, time:number, mineral:boolean) {
  const angle=time*(mineral?.19:.13)+(mineral?1.2:3.7), c=Math.cos(angle)*1.85,s=Math.sin(angle)*1.85;
  const moon={x:project.u.x*c+(project.v.x*.8+project.normal.x*.6)*s,
    y:project.u.y*c+(project.v.y*.8+project.normal.y*.6)*s,z:project.u.z*c+(project.v.z*.8+project.normal.z*.6)*s};
  const along=dot(moon,light),offset=dot(moon,moon)-along*along;
  let shadow:Vector3|null=null;
  if(along>0&&offset<1) {
    const t=along-Math.sqrt(1-offset),point={x:moon.x-light.x*t,y:moon.y-light.y*t,z:moon.z-light.z*t};
    if(point.z>0&&dot(point,light)>0) shadow=point;
  }
  return {moon,shadow,darkness:planetShadow(moon,light)};
}

/** Exact projected overlap; a transit is geometric, never an event-director timer. */
export function diskOverlap(a:number,b:number,d:number) {
  if(a<=0||b<=0||d>=a+b)return 0;
  if(d<=Math.abs(a-b))return Math.PI*Math.min(a,b)**2;
  const x=(d*d+a*a-b*b)/(2*d*a),y=(d*d+b*b-a*a)/(2*d*b);
  return a*a*Math.acos(Math.max(-1,Math.min(1,x)))+b*b*Math.acos(Math.max(-1,Math.min(1,y)))-.5*Math.sqrt(Math.max(0,(-d+a+b)*(d+a-b)*(d-a+b)*(d+a+b)));
}
