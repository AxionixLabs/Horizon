import { useEffect, useState } from "react";

export interface PaintResource {url:string;width:number;height:number}
type PaintStatus="loading"|"ready"|"failed";
/** 固定资源组整体就绪；取消、超时及迟到回执均不得覆盖新挂载状态。 */
export function usePaintResources(resources:readonly PaintResource[],enabled=true){
  const [status,setStatus]=useState<PaintStatus>("loading");
  useEffect(()=>{
    if(!enabled){setStatus("loading");return;}
    setStatus("loading");
    let disposed=false,settled=false;
    const images=resources.map(resource=>{const image=new Image();image.src=resource.url;return image;});
    const finish=(next:PaintStatus)=>{
      if(disposed||settled)return;
      settled=true;clearTimeout(timer);
      if(next==="failed")for(const image of images)image.removeAttribute("src");
      setStatus(next);
    };
    const timer=setTimeout(()=>finish("failed"),8000);
    void Promise.all(images.map(async(image,index)=>{
      await image.decode();
      const resource=resources[index]!;
      if(image.naturalWidth!==resource.width||image.naturalHeight!==resource.height)throw new Error("森林素材尺寸不匹配");
    })).then(()=>finish("ready"),()=>finish("failed"));
    return()=>{disposed=true;clearTimeout(timer);if(!settled)for(const image of images)image.removeAttribute("src");};
  },[resources,enabled]);
  return {status:enabled?status:"loading" as const,fail:()=>setStatus("failed")};
}
