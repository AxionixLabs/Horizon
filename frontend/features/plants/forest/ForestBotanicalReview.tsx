import type { PlantConfig } from "../../../../src/plants/types.js";
import type { ForestEnvironment } from "./environment.js";
import { CANOPY_SITES } from "./illustration-layout.js";
import { embeddedPlantFrame } from "./illustration-botanical.js";
import { useBotanicalPaint } from "./BotanicalPaint.js";
import { PlantArt } from "./PlantArt.js";
import { PLANT_ART_ANCHOR,PLANT_ART_VIEW } from "./art-composition.js";

const forms:readonly PlantConfig["form"][]=["fern","broadleaf","flower","other","broadleaf","succulent"];
/** 非业务样本。原画本身不挖空，根部软遮挡露出原有野生植被。 */
export function ForestBotanicalReview({environment}:{environment:ForestEnvironment}){
  const paint=useBotanicalPaint(true);
  return <div className="forest-botanical-review" data-botanical-status={paint.status} aria-hidden="true">
    {CANOPY_SITES.map((site,i)=>{
      const f=embeddedPlantFrame(site);
      return <div key={site.id} className="forest-botanical-sample" data-site-id={site.id}
        style={{left:f.left+"%",top:f.top+"%",width:f.widthPercent+"%",aspectRatio:PLANT_ART_VIEW.width+"/"+PLANT_ART_VIEW.height,transform:"translate(-50%,-"+PLANT_ART_ANCHOR*100+"%)"}}>
        <PlantArt form={forms[i]!} environment={environment} painted={paint.status==="ready"} onPaintError={paint.fail} embedded/>
      </div>;
    })}
  </div>;
}
