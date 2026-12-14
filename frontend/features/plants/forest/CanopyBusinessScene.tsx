import type { ForestAttention } from "./forest-interaction.js";
import type { PlantView } from "../plant-view.js";
import { plantsInGrove } from "../plant-view.js";
import { ForestIllustrationMotion } from "./ForestIllustrationMotion.js";
import { ForestCanopyBotanicals } from "./ForestCanopyBotanicals.js";
import { CANOPY_ART } from "./illustration-layout.js";
import { usePaintResources } from "./use-paint-resources.js";
import type { ForestEnvironment } from "./environment.js";

const url=new URL("./paint/enchanted/enchanted-canopy.webp",import.meta.url).href;
const resources=[{url,width:CANOPY_ART.width,height:CANOPY_ART.height}] as const;
export function useCanopyBusinessScene(attempt:number){return usePaintResources(resources,true,attempt);}
/** 只消费已授权页面的快照；不发起业务读取、不创造样本、不改变权限。 */
export function CanopyBusinessScene({plants,grove,environment,onError,selected,attention}:{plants:readonly PlantView[];grove:string;environment:ForestEnvironment;onError:()=>void;selected:string|null;attention:ForestAttention}){
  const items=plantsInGrove(plants,grove).map(({plant,site})=>({id:plant.id,siteId:site.id,form:plant.form}));
  return <ForestIllustrationMotion url={url} sourceBlob={CANOPY_ART.gitBlob} environment={environment} onError={onError} canopy botanical={<ForestCanopyBotanicals items={items} environment={environment} inAtmosphere selected={selected} attention={attention}/>}/>;
}
