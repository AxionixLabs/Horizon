import type { ForestAttentionKind } from "./forest-interaction.js";
import type { PlantView } from "../plant-view.js";
import { needsCare, plantsInGrove } from "../plant-view.js";
import { PLANT_ART_ANCHOR,PLANT_ART_VIEW } from "./art-composition.js";
import { forestPlantHit,type ForestProjection } from "./forest-projection.js";
import type { ForestEnvironment } from "./environment.js";
import { useBotanicalPaint } from "./BotanicalPaint.js";
import { PlantArt } from "./PlantArt.js";

export function ForestPlants({ plants, grove, selected, environment, onSelect,disabled,saved,projection="legacy",onAttention }: { plants: readonly PlantView[]; grove: string; selected: string | null; environment: ForestEnvironment; onSelect: (id: string, source: HTMLElement) => void;disabled?:boolean;saved?:{id:string;nonce:number}|null;projection?:ForestProjection;onAttention?:(kind:ForestAttentionKind,id:string,active:boolean)=>void }) {
  const entries = plantsInGrove(plants, grove);
  const paint=useBotanicalPaint(projection==="legacy"&&entries.length>0);
  return <div className="forest-plant-layer" data-botanical-status={projection==="legacy"?paint.status:"shared-scene"} data-forest-projection={projection}>
    {entries.map(({plant,site}) => {const {frame}=forestPlantHit(site.id,projection);return <button type="button" key={plant.id} disabled={disabled} data-plant-id={plant.id} data-selected={selected===plant.id} data-due={needsCare(plant)}
      className="forest-plant-node" style={{left:frame.left+"%",top:frame.top+"%",width:frame.widthPercent+"%",aspectRatio:PLANT_ART_VIEW.width+"/"+PLANT_ART_VIEW.height,transform:"translate(-50%,-"+PLANT_ART_ANCHOR*100+"%)"}}
      aria-label={plant.name + (needsCare(plant) ? "，待养护复查" : "")} aria-pressed={selected===plant.id}
      onPointerEnter={event=>{if(!disabled&&event.pointerType!=="touch")onAttention?.("pointer",plant.id,true);}}
      onPointerLeave={()=>{onAttention?.("pointer",plant.id,false);onAttention?.("press",plant.id,false);}}
      onPointerDown={event=>{if(!disabled&&event.isPrimary&&event.button===0)onAttention?.("press",plant.id,true);}}
      onPointerUp={()=>onAttention?.("press",plant.id,false)} onPointerCancel={()=>onAttention?.("press",plant.id,false)} onLostPointerCapture={()=>onAttention?.("press",plant.id,false)}
      onFocus={()=>{if(!disabled)onAttention?.("focus",plant.id,true);}} onBlur={()=>{onAttention?.("focus",plant.id,false);onAttention?.("press",plant.id,false);}}
      onClick={event => onSelect(plant.id, event.currentTarget)}>
      {projection==="legacy"&&<span className="forest-plant-body" style={{transformOrigin:"50% "+PLANT_ART_ANCHOR*100+"%"}}><PlantArt form={plant.form} environment={environment} painted={paint.status==="ready"} onPaintError={paint.fail}/></span>}<span className="forest-plant-name">{plant.name}</span><i aria-hidden="true" className="forest-plant-beacon"/>{saved?.id===plant.id&&<i key={saved.nonce} aria-hidden="true" className="forest-plant-saved"/>}
    </button>})}
  </div>;
}
