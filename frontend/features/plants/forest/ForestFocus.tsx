import { useEffect,useState } from "react";
import type { IllustrationSite } from "./illustration-layout.js";
import { FOREST_VIEW } from "./composition.js";

type Site=IllustrationSite;
/** 装饰焦点独立于命中区域：移动的只有光，按钮立即绑定最新选择。 */
export function ForestFocus({site,visible}:{site:Site|undefined;visible:boolean}){
  const [anchor,setAnchor]=useState<Site|undefined>(site);
  useEffect(()=>{if(site)setAnchor(site);},[site]);
  const target=site??anchor;
  return <div className="forest-focus" data-visible={visible&&Boolean(site)} aria-hidden="true"
    style={{left:(target?.x??FOREST_VIEW.width/2)/FOREST_VIEW.width*100+"%",top:(target?.y??FOREST_VIEW.height/2)/FOREST_VIEW.height*100+"%",width:(target?.rx??0)*3/FOREST_VIEW.width*100+"%"}}/>;
}
