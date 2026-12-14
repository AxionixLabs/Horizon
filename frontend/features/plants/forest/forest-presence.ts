/** 局部空气扰动，使用森林坐标而非设备像素；不改变业务命中区。 */
export interface ForestPoint {x:number;y:number}
export type PresenceKind="mote"|"firefly"|"plant";
export function presenceResponse(origin:ForestPoint,pointer:ForestPoint,kind:PresenceKind){
  const dx=origin.x-pointer.x,dy=origin.y-pointer.y,distance=Math.hypot(dx,dy);
  const radius=kind==="plant"?155:kind==="firefly"?135:165;
  const t=Math.max(0,1-distance/radius),weight=t*t*(3-2*t);
  const limit=kind==="firefly"?24:kind==="mote"?18:0;
  const denominator=Math.max(28,distance);
  return {x:dx/denominator*limit*weight,y:dy/denominator*limit*weight,angle:kind==="plant"?Math.max(-1,Math.min(1,dx/35))*2.8*weight:0,weight};
}
