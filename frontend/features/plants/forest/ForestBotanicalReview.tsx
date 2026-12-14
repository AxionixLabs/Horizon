import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import { CANOPY_SITES } from "./illustration-layout.js";
import type { BotanicalArtVariant } from "./canopy-botanical-contract.js";
import { ForestCanopyBotanicals } from "./ForestCanopyBotanicals.js";

const forms:readonly PlantConfig["form"][]=["fern","broadleaf","flower","other","broadleaf","succulent"];
const samples=CANOPY_SITES.map((site,i)=>({id:site.id,siteId:site.id,form:forms[i]!}));
/** 独立校对样本不进入真实业务。 */
export function ForestBotanicalReview({environment,occlusion=true,variant="canopy",inAtmosphere=false}:{environment:ForestEnvironment;occlusion?:boolean;variant?:BotanicalArtVariant;inAtmosphere?:boolean}){
  return <ForestCanopyBotanicals items={samples} environment={environment} occlusion={occlusion} variant={variant} inAtmosphere={inAtmosphere} review/>;
}
