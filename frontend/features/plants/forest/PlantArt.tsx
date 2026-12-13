import { useId } from "react";
import type { PlantConfig } from "../../../../src/plants/types.js";
import { PLANT_ART_VIEW } from "./art-composition.js";
import type { BotanicalArtVariant } from "./canopy-botanical-contract.js";
import { BotanicalPaint } from "./BotanicalPaint.js";
import type { ForestEnvironment } from "./environment.js";

/** 五类低成本矢量植株；只表示成员配置的形态，不声称精确识别品种。 */
export function PlantArt({ form, environment: e, painted=false, onPaintError=()=>{}, embedded=false, paintVariant="legacy", paintFilter }: { form: PlantConfig["form"]; environment: ForestEnvironment; painted?:boolean;onPaintError?:()=>void;embedded?:boolean;paintVariant?:BotanicalArtVariant;paintFilter?:string }) {
  const id = useId(), fill = "url(#" + id + ")";
  const leaf = "M0 0 Q-27 -22 -20 -51 Q12 -48 22 -27 Q20 -9 0 0Z";
  return <svg viewBox={Object.values(PLANT_ART_VIEW).join(" ")} aria-hidden="true" focusable="false" className="forest-plant-art" data-artwork={painted?"painted":"vector"} data-wetting={e.rain>0}>
    <defs><linearGradient id={id} x1="0" y1="1" x2=".9" y2="0"><stop stopColor={e.leafShadow}/><stop offset=".7" stopColor={e.plantLight}/><stop offset="1" stopColor={e.plantRim}/></linearGradient></defs>
    {!embedded&&<><path d="M-37 3 Q-26 -5 -9 -3 Q5 -8 28 -2 L41 4 Q23 10 4 7 Q-16 12 -37 3Z" fill="#071a21" opacity=".33"/>
    <path d="M-20 3 Q-8 -2 0 0 Q11 -3 24 3 Q8 6 -20 3Z" fill={e.soilLight} opacity=".28"/></>}
    {painted ? <BotanicalPaint form={form} environment={e} onError={onPaintError} variant={paintVariant} filter={paintFilter}/> : form === "fern" ? <g fill={fill} stroke={e.plantLight} strokeWidth=".8">
      {[-55,-28,0,28,55].map((angle,index) => <g key={angle} transform={"rotate(" + angle + ") scale(" + (index%2 ? .84 : 1) + ")"}>
        <path d="M0 0 Q-4 -46 0 -89" fill="none" strokeWidth="1.8"/>
        {Array.from({length:6},(_,i) => <g key={i} transform={"translate(0 " + (-13-i*11) + ") scale(" + (1-i*.12) + ")"}><path d="M0 0 Q-22 -3 -23 -16 Q-8 -15 0 0Z M0 0 Q22 -4 23 -16 Q8 -15 0 0Z"/></g>)}
      </g>)}
    </g> : form === "succulent" ? <g fill={fill} stroke={e.leafShadow} strokeWidth="1.2">
      {[-72,-45,-20,20,45,72].map(angle => <path key={angle} transform={"rotate(" + angle + ")"} d="M0 0 Q-16 -26 0 -62 Q16 -26 0 0Z"/>)}
      {[-33,0,33].map(angle => <path key={angle} transform={"rotate(" + angle + ") scale(.65)"} d="M0 0 Q-14 -28 0 -72 Q14 -28 0 0Z"/>)}
    </g> : <g fill={fill}>
      <path d="M0 0 Q-4 -54 0 -92 M0 -18 Q-26 -49 -45 -57 M0 -30 Q22 -57 45 -64" stroke={e.leafLight} strokeWidth="2.2" fill="none"/>
      {[-65,-36,18,55].map((angle,index) => <g key={angle} transform={"translate(" + (index<2?-3:3) + " " + (-12-index*10) + ") rotate(" + angle + ") scale(" + (form==="other"?.83:1) + ")"}>
        <path d={leaf} stroke={e.plantRim} strokeOpacity=".24" strokeWidth=".8"/><path className="plant-art-wet" d="M-20 -51 Q12 -48 22 -27 Q20 -9 0 0" stroke={e.plantRim} strokeWidth="1.15" opacity={e.wetness*.5} fill="none"/><path d="M0 0 Q-4 -26 -20 -51" stroke={e.leafTip} strokeOpacity=".55" strokeWidth="1" fill="none"/>
      </g>)}
      <path d="M0 -62 Q-19 -82 0 -105 Q20 -82 0 -62Z"/>
      {form === "flower" && <g fill={e.petal} stroke={e.petalLight} strokeWidth=".6">{[-29,0,29].map((x,i) => <g key={x} transform={"translate(" + x + " " + (-77-i%2*25) + ")"}>{[0,72,144,216,288].map(a => <ellipse key={a} cy="-8" rx="5" ry="9" transform={"rotate(" + a + ")"}/>)}<circle r="4" fill={e.light}/></g>)}</g>}
    </g>}
  </svg>;
}
