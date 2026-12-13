import { FOREST_VIEW } from "./composition.js";
import { seeded } from "./optical-depth.js";
export const RAIN_BUDGET=40;
const rain=Array.from({length:RAIN_BUDGET},(_,i)=>({x:seeded(i+700)*FOREST_VIEW.width,y:seeded(i+800)*FOREST_VIEW.height,delay:-seeded(i+900)*2}));
export function ForestRain({intensity}:{intensity:number}){
  return <g className="plant-forest-rainfield" opacity={intensity*.48} stroke="#d4e4df" strokeWidth=".8">
    {rain.map((r,i)=><path key={i} className="plant-forest-rain" style={{animationDelay:r.delay+"s"}} d={"M"+r.x+" "+r.y+" l-7 32"}/>)}
  </g>;
}
