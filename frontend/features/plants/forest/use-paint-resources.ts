import { useEffect,useMemo,useState } from "react";
import { paintStatus,settlePaintLoad,type PaintLoadState,type PaintStatus } from "./paint-load-state.js";

export interface PaintResource {url:string;width:number;height:number}
/** 资源组、启用状态和请求身份绑定；渲染阶段即屏蔽上次就绪状态。 */
export function usePaintResources(resources:readonly PaintResource[],enabled=true,attempt=0){
  const token=useMemo(()=>({}),[resources,enabled,attempt]);
  const [state,setState]=useState<PaintLoadState>(()=>({token,status:"loading"}));
  useEffect(()=>{
    setState({token,status:"loading"});
    if(!enabled)return;
    let disposed=false,settled=false;
    const images=resources.map(resource=>{const image=new Image();image.src=resource.url;return image;});
    const finish=(next:PaintStatus)=>{
      if(disposed||settled)return;
      settled=true;clearTimeout(timer);
      if(next==="failed")for(const image of images)image.removeAttribute("src");
      setState(current=>settlePaintLoad(current,token,next));
    };
    const timer=setTimeout(()=>finish("failed"),8000);
    void Promise.all(images.map(async(image,index)=>{
      await image.decode();
      const resource=resources[index]!;
      if(image.naturalWidth!==resource.width||image.naturalHeight!==resource.height)throw new Error("森林素材尺寸不匹配");
    })).then(()=>finish("ready"),()=>finish("failed"));
    return()=>{disposed=true;clearTimeout(timer);if(!settled)for(const image of images)image.removeAttribute("src");};
  },[resources,enabled,token]);
  return {status:paintStatus(state,token,enabled),fail:()=>setState(current=>settlePaintLoad(current,token,"failed"))};
}
