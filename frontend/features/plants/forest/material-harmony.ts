/** 同一视觉预算分配给暖色、散射、光束和湿润；不代表光能守恒或实际像素亮度。 */
interface HarmonyClimate {daylight:number;direct:number;fog:number;warmGlow:number}
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function materialHarmony(e:HarmonyClimate){
  const day=clamp(e.daylight),sun=Math.min(day,clamp(e.direct)),fog=clamp(e.fog),warm=clamp(e.warmGlow);
  // 强直射和暖霞占用同一光场，避免固定原画高光再叠多层暖光。
  const overlap=clamp(sun+.55*warm);
  return {
    warmthScale:1-.20*overlap,
    beamScale:1-.22*overlap-.18*fog,
    dappleScale:1-.25*overlap,
    veilScale:1-.14*overlap,
    // 地面湿润仅作为补光，主体湿润由叶面和凝露材质表达。
    wetLimit:(.038+.022*day)*(1-.40*fog),
  };
}
export function groundWetOpacity(e:HarmonyClimate&{wetness:number}){
  return materialHarmony(e).wetLimit*clamp(e.wetness);
}
