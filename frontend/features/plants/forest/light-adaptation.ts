/** 有界显示色调适应，不是 HDR 色调映射或真实眼睛曝光。 */
interface LightClimate {daylight:number;direct:number;fog:number;warmGlow:number}
const clamp=(v:number,min=0,max=1)=>Math.max(min,Math.min(max,v));
const round=(v:number)=>Math.round(v*100000)/100000;
export function toneEndpoints(e:LightClimate){
  const day=clamp(e.daylight),sun=Math.min(day,clamp(e.direct)),fog=clamp(e.fog),warm=clamp(e.warmGlow);
  return {
    black:round(.009+.013*(1-day)+.005*fog),
    white:round(clamp(.70+.25*day+.025*sun+.015*warm-.012*fog,.68,.98)),
  };
}
/** contrast 在 brightness 之前：黑白端点均留余量，不通过叠加白雾提亮暗部。 */
export function toneFilter(black:number,white:number,saturation:number,hue:number){
  const lo=clamp(black,0,.04),hi=clamp(white,.60,.98);
  const brightness=round(lo+hi),contrast=round((hi-lo)/(hi+lo));
  return {black:lo,white:hi,brightness,contrast,filter:"saturate("+saturation+") hue-rotate("+hue+"deg) contrast("+contrast+") brightness("+brightness+")"};
}
/** 仅对已完成色相/饱和度调整的单通道采样，匹配 CSS 两级线性映射。 */
export function sampleTone(tone:Pick<ReturnType<typeof toneFilter>,"brightness"|"contrast">,value:number){
  return clamp(((clamp(value)-.5)*tone.contrast+.5)*tone.brightness);
}
