import type { IllustrationSite } from "./illustration-layout.js";
import { FOREST_VIEW } from "./composition.js";
import { PLANT_ART_VIEW, PLANT_ART_ANCHOR } from "./art-composition.js";
/** 共享业务投影公式，但样本采用更克制的图幅，与原画野生植物共同生长。 */
export function embeddedPlantFrame(site:IllustrationSite){
  const width=site.rx*2;
  return {
    x:site.x-width/2,y:site.y-width*PLANT_ART_VIEW.height/PLANT_ART_VIEW.width*PLANT_ART_ANCHOR,
    width,height:width*PLANT_ART_VIEW.height/PLANT_ART_VIEW.width,
    left:site.x/FOREST_VIEW.width*100,top:site.y/FOREST_VIEW.height*100,
    widthPercent:width/FOREST_VIEW.width*100,
  };
}
