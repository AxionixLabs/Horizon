import { useId } from "react";
import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import { PLANT_ART_VIEW } from "./art-composition.js";
import { BOTANICAL_SIZE, botanicalFrame, botanicalMaterial } from "./botanical-material.js";
import { usePaintResources } from "./use-paint-resources.js";

const url=new URL("./paint/botanical.png",import.meta.url).href;
const resources=[{url,...BOTANICAL_SIZE}] as const;
export function useBotanicalPaint(enabled:boolean){return usePaintResources(resources,enabled);}
export function BotanicalPaint({form,environment,onError}:{form:PlantConfig["form"];environment:ForestEnvironment;onError:()=>void}){
  const id=useId(),material=botanicalMaterial(environment),frame=botanicalFrame(form);
  return <g data-botanical-paint="true">
    <defs><clipPath id={id}><rect {...PLANT_ART_VIEW}/></clipPath></defs>
    <g clipPath={"url(#"+id+")"}>
      <image href={url} {...frame} preserveAspectRatio="none" className="plant-botanical-image" style={{filter:material.filter}} onError={onError}/>
    </g>
  </g>;
}
