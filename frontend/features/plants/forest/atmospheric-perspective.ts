/** 二维空气透视：与原画中远景光廊标定，不是深度图或空间模糊。 */
interface PerspectiveClimate {daylight:number;direct:number;fog:number}
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function atmosphericPerspective(e:PerspectiveClimate){
  const day=clamp(e.daylight),fog=clamp(e.fog),cloud=day-Math.min(day,clamp(e.direct));
  return {
    // 雾扩展水平方向而非覆盖前景；纵向软边在画面下三分之一之前结束。
    cx:.55,cy:.41,r:.48+.07*fog,scaleY:.57+.08*fog,
    veil:.038+.19*fog+.028*cloud,
    farAir:.19+.40*fog,nearAir:.12+.10*fog,
    farCore:.27,nearCore:.14,
  };
}
export function perspectiveGradientTransform(p:{cx:number;cy:number;scaleY:number}){
  return "translate("+p.cx+" "+p.cy+") scale(1 "+p.scaleY+") translate("+(-p.cx)+" "+(-p.cy)+")";
}
