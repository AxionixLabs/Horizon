import { useEffect,useState } from "react";
import { ILLUSTRATION_LAYOUTS,ILLUSTRATION_DEFAULT,assertIllustrationAsset,type IllustrationId } from "./illustration-layout.js";
import { ForestIllustrationMotion } from "./ForestIllustrationMotion.js";
import type { ForestEnvironment } from "./environment.js";
import type { BotanicalArtVariant } from "./canopy-botanical-contract.js";
import { ForestBotanicalReview } from "./ForestBotanicalReview.js";
import { ForestSiteOverlay } from "./ForestSiteOverlay.js";

const bundled=import.meta.glob<string>("./paint/enchanted/*.webp",{eager:true,query:"?url",import:"default"});
type ReviewState={kind:"idle"|"loading"}|{kind:"error";message:string}|{kind:"ready";url:string};
function IllustrationAsset({id,sites,environment,living,samples,occlusion,variant}:{id:IllustrationId;sites:boolean;environment:ForestEnvironment;living:boolean;samples:boolean;occlusion:boolean;variant:BotanicalArtVariant}){
  const layout=ILLUSTRATION_LAYOUTS[id],art=layout.art;
  const bundledUrl=bundled["./paint/enchanted/"+art.name];
  const [file,setFile]=useState<File|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [state,setState]=useState<ReviewState>({kind:"idle"});
  useEffect(()=>{
    if(!file&&!bundledUrl){setState({kind:"idle"});return;}
    let disposed=false,settled=false,objectUrl:string|undefined,image:HTMLImageElement|undefined;
    const controller=new AbortController();
    const cleanup=()=>{image?.removeAttribute("src");if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=undefined;}};
    const fail=(message:string)=>{
      if(disposed||settled)return;
      settled=true;clearTimeout(timer);controller.abort();cleanup();setState({kind:"error",message});
    };
    const timer=setTimeout(()=>fail("本地插画读取超时"),8000);
    setState({kind:"loading"});
    void (async()=>{
      const blob=file??await (async()=>{
        const response=await fetch(bundledUrl!,{signal:controller.signal,cache:"no-store"});
        if(!response.ok)throw new Error("本地候选素材读取失败");
        return response.blob();
      })();
      if(blob.size!==art.bytes||blob.size>350000)throw new Error("素材大小与当前版本不一致");
      const bytes=await blob.arrayBuffer();
      const digest=await crypto.subtle.digest("SHA-256",bytes);
      const hex=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
      assertIllustrationAsset(art,bytes.byteLength,hex);
      if(disposed||settled)return;
      objectUrl=URL.createObjectURL(new Blob([bytes],{type:"image/webp"}));
      image=new Image();image.src=objectUrl;
      await image.decode();
      assertIllustrationAsset(art,bytes.byteLength,hex,image.naturalWidth,image.naturalHeight);
      if(disposed||settled)return;
      settled=true;clearTimeout(timer);
      setState({kind:"ready",url:objectUrl});
    })().catch(error=>fail(error instanceof Error?error.message:"候选素材无法读取"));
    return()=>{disposed=true;clearTimeout(timer);controller.abort();cleanup();};
  },[art,bundledUrl,file,attempt]);
  const error=()=>setState({kind:"error",message:"插画显示失败，请重新选择素材"});
  return <>
    <div className="forest-illustration-controls">
      <label>选择离线素材 <input type="file" accept="image/webp,.webp" onChange={event=>{const selected=event.target.files?.[0];if(!selected)return;setState({kind:"loading"});setFile(selected);setAttempt(value=>value+1);event.currentTarget.value="";}}/></label>
      <button type="button" onClick={()=>{setState({kind:"loading"});setFile(null);setAttempt(value=>value+1);}}>恢复内置原画</button>
      <span>仅开发试验 · 不上传 · 不使用真实植物或实况天气</span>
    </div>
    <div className="forest-preview-stage" data-art-review={state.kind} data-illustration={id} data-terrain={layout.terrain}>
      {state.kind==="ready"?<>{living?<ForestIllustrationMotion url={state.url} environment={environment} onError={error} canopy={id==="canopy"} sourceBlob={art.gitBlob} botanical={id==="canopy"&&samples?<ForestBotanicalReview key={variant} environment={environment} occlusion={occlusion} variant={variant} inAtmosphere/>:undefined}/>:<img className="forest-illustration-image" src={state.url} alt={layout.label} width={art.width} height={art.height} onError={error}/>}
        {!living&&id==="canopy"&&samples&&<ForestBotanicalReview key={variant} environment={environment} occlusion={occlusion} variant={variant}/>}
        {sites&&<ForestSiteOverlay sites={layout.sites}/>}</>:<div className="forest-illustration-placeholder" role={state.kind==="error"?"alert":"status"}>{state.kind==="error"?state.message:state.kind==="loading"?"正在校验本地插画…":"请选取 "+art.name}</div>}
    </div>
    <p>{id==="canopy"?"已选构图 · 林下植被保持完整，六处仅为隐形根部锚点。样本不代表真实植物；动态模式尝试抑制 41 个明显固定光点；原画和微小亮点仍保留。":id==="neutral"?"历史裸土方案 · 不作为正式构图。":"历史溪流方案 · 不作为正式构图。"} {living?"当前为同一原画的动态光学试验；背景与样本共享光场；已选原画的修复层解码成功后才生效，加载失败保留原画。并非独立昼夜及天气重绘。":"无处理原画。"}</p>
  </>;
}
export function ForestIllustrationReview({sites,environment,living}:{sites:boolean;environment:ForestEnvironment;living:boolean}){
  const [id,setId]=useState<IllustrationId>(ILLUSTRATION_DEFAULT);
  const [samples,setSamples]=useState(false);
  const [occlusion,setOcclusion]=useState(true);
  const [variant,setVariant]=useState<BotanicalArtVariant>("canopy");
  return <section className="forest-illustration-review" aria-label="幻光森林插画校对">
    <div role="group" aria-label="候选插画" className="forest-illustration-choices">
      {(["canopy","neutral","glowing"] as const).map(value=><button key={value} type="button" aria-pressed={value===id} onClick={()=>setId(value)}>{ILLUSTRATION_LAYOUTS[value].label}</button>)}
    </div>
    {id==="canopy"&&<label className="forest-embedded-toggle"><input type="checkbox" checked={samples} onChange={e=>setSamples(e.target.checked)}/> 植株融合校对（非业务样本）</label>}
    {id==="canopy"&&samples&&<label className="forest-embedded-toggle"><input type="checkbox" checked={occlusion} onChange={e=>setOcclusion(e.target.checked)}/> 原画枝叶遮挡</label>}
    {id==="canopy"&&samples&&<label className="forest-embedded-toggle"><input type="checkbox" checked={variant==="legacy"} onChange={e=>setVariant(e.target.checked?"legacy":"canopy")}/> 对照旧植株图集</label>}
    <IllustrationAsset key={id} id={id} sites={sites} environment={environment} living={living} samples={samples} occlusion={occlusion} variant={variant}/>
  </section>;
}
