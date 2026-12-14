import { WIND_MAX_SHIFT,WIND_RENDER_SIZE,WIND_REGIONS } from "./canopy-wind-field.js";
import type { WindFrame } from "./canopy-wind-renderer.js";

type Region=typeof WIND_REGIONS[number];
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
const hash=(i:number,seed:number)=>{const n=Math.sin(i*127.1+seed*311.7)*43758.5453;return (n-Math.floor(n))*2-1;};
/** 连续随机风：五次插值使节点的速度及加速度均为零，不逐帧抽随机数。 */
export function windNoise(t:number,seed:number){
  const i=Math.floor(t),u=t-i,q=u*u*u*(u*(u*6-15)+10);
  return hash(i,seed)*(1-q)+hash(i+1,seed)*q;
}
/** CPU/GPU 共用同一时间模型，空间形变仍由各自渲染器负责。 */
export function windShift(region:Region,frame:WindFrame){
  const {time:t,rain,seed,gust}=frame,phase=region.phase;
  const local=t-(region.x/WIND_RENDER_SIZE.width)*.9;
  const envelope=.28+.72*(windNoise(t*.16,seed+9)+1)/2;
  const wave=(windNoise(local*.36,seed)*.62+windNoise(t*.83+phase,seed+phase)*.38)*envelope;
  const delay=(gust[2]>=0?region.x:WIND_RENDER_SIZE.width-region.x)*.0008;
  const q=clamp((gust[0]-delay)/Math.max(.1,gust[1]*.78),0,1);
  const pulse=Math.sin(q*Math.PI)*Math.sin(q*1.5*Math.PI)*gust[2]*gust[3];
  const shift=region.amplitude*(wave*(.55+rain*.18)+pulse*.83);
  return [clamp(shift,-WIND_MAX_SHIFT,WIND_MAX_SHIFT)*(frame.blend??1),clamp(shift*.17*windNoise(t*.44+phase,seed+3),-WIND_MAX_SHIFT,WIND_MAX_SHIFT)*(frame.blend??1)] as const;
}
export function approachWindClimate(current:number,target:number,seconds:number){
  return current+(target-current)*(1-Math.exp(-Math.max(0,seconds)/1.15));
}
