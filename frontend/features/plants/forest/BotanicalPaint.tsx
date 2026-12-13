import { useId } from "react";
import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import { PLANT_ART_VIEW } from "./art-composition.js";
import { BOTANICAL_SIZE, botanicalFrame, botanicalMaterial } from "./botanical-material.js";
import { CANOPY_BOTANICAL_ART,type BotanicalArtVariant } from "./canopy-botanical-contract.js";
import { usePaintResources } from "./use-paint-resources.js";

const urls={
  legacy:new URL("./paint/botanical.png",import.meta.url).href,
  canopy:new URL("./paint/enchanted/botanical-canopy.webp",import.meta.url).href,
} as const;
const resources={
  legacy:[{url:urls.legacy,...BOTANICAL_SIZE}],
  canopy:[{url:urls.canopy,width:CANOPY_BOTANICAL_ART.width,height:CANOPY_BOTANICAL_ART.height}],
} as const;
export function useBotanicalPaint(enabled:boolean,variant:BotanicalArtVariant="legacy"){return usePaintResources(resources[variant],enabled);}
export function BotanicalPaint({form,environment,onError,variant="legacy",filter}:{form:PlantConfig["form"];environment:ForestEnvironment;onError:()=>void;variant?:BotanicalArtVariant;filter?:string}){
  const id=useId(),material=botanicalMaterial(environment),frame=botanicalFrame(form);
  return <g data-botanical-paint="true" data-botanical-variant={variant}>
    <defs><clipPath id={id}><rect {...PLANT_ART_VIEW}/></clipPath></defs>
    <g clipPath={"url(#"+id+")"}>
      <image href={urls[variant]} {...frame} preserveAspectRatio="none" className="plant-botanical-image" style={{filter:filter??material.filter}} onError={onError}/>
    </g>
  </g>;
}
