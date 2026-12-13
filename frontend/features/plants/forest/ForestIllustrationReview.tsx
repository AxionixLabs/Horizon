import { useEffect, useState } from "react";
import { ENCHANTED_ART, ENCHANTED_BYTE_BUDGET, assertEnchantedDimensions, assertEnchantedIdentity } from "./illustration-contract.js";
import { ForestIllustrationMotion } from "./ForestIllustrationMotion.js";
import type { ForestEnvironment } from "./environment.js";
import { ForestSiteOverlay } from "./ForestSiteOverlay.js";

// 可选的离线导入素材。未安装时构建仍可正常进行；不会从网络第三方下载。
const bundled=import.meta.glob<string>("./paint/enchanted/*.webp",{eager:true,query:"?url",import:"default"});
const bundledUrl=bundled["./paint/enchanted/"+ENCHANTED_ART.name];
type ReviewState={kind:"idle"|"loading"}|{kind:"error";message:string}|{kind:"ready";url:string};

export function ForestIllustrationReview({sites,environment,living}:{sites:boolean;environment:ForestEnvironment;living:boolean}) {
  const [file,setFile]=useState<File|null>(null);
  const [state,setState]=useState<ReviewState>({kind:"idle"});
  useEffect(()=>{
    if(!file&&!bundledUrl){setState({kind:"idle"});return;}
    let disposed=false,objectUrl:string|undefined;
    const controller=new AbortController();
    setState({kind:"loading"});
    void (async()=>{
      const blob=file??await (async()=>{
        const response=await fetch(bundledUrl!,{signal:controller.signal,cache:"no-store"});
        if(!response.ok)throw new Error("本地候选素材读取失败");
        return response.blob();
      })();
      if(blob.size!==ENCHANTED_ART.bytes||blob.size>ENCHANTED_BYTE_BUDGET)throw new Error("素材大小与已校对版本不一致");
      const bytes=await blob.arrayBuffer();
      const digest=await crypto.subtle.digest("SHA-256",bytes);
      assertEnchantedIdentity(bytes.byteLength,Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join(""));
      if(disposed)return;
      objectUrl=URL.createObjectURL(new Blob([bytes],{type:"image/webp"}));
      const image=new Image();
      image.src=objectUrl;
      await image.decode();
      assertEnchantedDimensions(image.naturalWidth,image.naturalHeight);
      if(!disposed)setState({kind:"ready",url:objectUrl});
    })().catch(error=>{
      if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=undefined;}
      if(!disposed)setState({kind:"error",message:error instanceof Error?error.message:"候选素材无法读取"});
    });
    return()=>{disposed=true;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[file]);
  return <section className="forest-illustration-review" aria-label="幻光森林插画校对">
    <div className="forest-illustration-controls">
      <label>选择离线素材 <input type="file" accept="image/webp,.webp" onChange={event=>setFile(event.target.files?.[0]??null)}/></label>
      <span>仅开发试验 · 不上传文件 · 不使用实况或真实植物</span>
    </div>
    <div className="forest-preview-stage" data-art-review={state.kind}>
      {state.kind==="ready"?<>{living?<ForestIllustrationMotion url={state.url} environment={environment} onError={()=>setState({kind:"error",message:"动态插画显示失败，请重新选择素材"})}/>:<img className="forest-illustration-image" src={state.url} alt="幻光森林候选插画" width={ENCHANTED_ART.width} height={ENCHANTED_ART.height}/>}{sites&&<ForestSiteOverlay/>}</>:<div className="forest-illustration-placeholder" role={state.kind==="error"?"alert":"status"}>{state.kind==="error"?state.message:state.kind==="loading"?"正在校验本地插画…":"请选取已校对的 enchanted-forest.webp，或使用离线导入工具安装。"}</div>}
    </div>
    <p>{living?"动态光学试验：固定原画中的光斑、水珠与溪水仍然存在；叠加日照、季节调色、空气、动态萤火与雨滴，不代表独立昼夜或晴雨插画已完成。":"无处理原画 · 保留独立美术校对。"}</p>
  </section>;
}
