import { useEffect,useRef,useState } from "react";
import type { ScheduledCareKind } from "../../../src/plants/types.js";
import type { PlantSuggestion } from "../../../src/plants/suggestion-types.js";
import { requestJson } from "../../shared/api.js";
import { AI_CAPABILITIES_CHANGED } from "../../shared/ai-capabilities.js";
import { careLabels,type PlantView } from "./plant-view.js";

export function ForestLetter({plant,actor,disabled,onAdopt}:{plant:PlantView;actor:string;disabled:boolean;onAdopt:(suggestion:PlantSuggestion,source:HTMLElement)=>void}){
  const [enabled,setEnabled]=useState(false),[open,setOpen]=useState(false),[kind,setKind]=useState<ScheduledCareKind>("water");
  const [result,setResult]=useState<PlantSuggestion|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    let status:AbortController|undefined;
    const refresh=()=>{
      status?.abort();setEnabled(false);pending.current?.abort();pending.current=null;setBusy(false);setResult(null);status=new AbortController();const controller=status;
      void requestJson<{enabled:boolean}>("/api/v1/plants/ai/status",{signal:controller.signal,cache:"no-store"}).then(value=>{
        if(controller.signal.aborted)return;
        setEnabled(value.enabled===true);
        if(!value.enabled){pending.current?.abort();pending.current=null;setBusy(false);setResult(null);setOpen(false);}
      }).catch(()=>{if(!controller.signal.aborted){setEnabled(false);pending.current?.abort();pending.current=null;setBusy(false);setResult(null);setOpen(false);}});
    };
    const storage=(event:StorageEvent)=>{if(event.key===AI_CAPABILITIES_CHANGED)refresh();};
    refresh();window.addEventListener("focus",refresh);window.addEventListener(AI_CAPABILITIES_CHANGED,refresh);window.addEventListener("storage",storage);
    return()=>{status?.abort();pending.current?.abort();pending.current=null;window.removeEventListener("focus",refresh);window.removeEventListener(AI_CAPABILITIES_CHANGED,refresh);window.removeEventListener("storage",storage);};
  },[actor]);
  useEffect(()=>{if(disabled&&pending.current){pending.current.abort();pending.current=null;setBusy(false);}},[disabled]);
  const cancel=()=>{pending.current?.abort();pending.current=null;setBusy(false);setOpen(false);setResult(null);setError("");};
  const generate=async()=>{
    if(pending.current||disabled||!enabled)return;
    const controller=new AbortController();pending.current=controller;setBusy(true);setError("");setResult(null);
    try{
      const suggestion=await requestJson<PlantSuggestion>("/api/v1/plants/"+encodeURIComponent(plant.id)+"/suggestion",{
        method:"POST",headers:{"x-platform-actor-id":actor},body:JSON.stringify({kind,revision:plant.revision}),signal:controller.signal,
      },310000);
      if(controller.signal.aborted||pending.current!==controller)return;
      if(suggestion.plantId!==plant.id||suggestion.revision!==plant.revision||suggestion.kind!==kind||
        (suggestion.intervalDays!==null&&(!Number.isInteger(suggestion.intervalDays)||suggestion.intervalDays<1||suggestion.intervalDays>3660))||
        typeof suggestion.reason!=="string"||typeof suggestion.observation!=="string")throw new Error("建议回执无效");
      setResult(suggestion);
    }catch(cause){if(!controller.signal.aborted&&pending.current===controller)setError(cause instanceof Error?cause.message:"生成失败");}
    finally{if(pending.current===controller){pending.current=null;setBusy(false);}}
  };
  if(!enabled)return null;
  return <section className="forest-letter" aria-label="森林来信">
    <button className="forest-letter-entry" type="button" disabled={disabled} aria-expanded={open} onClick={()=>open?cancel():setOpen(true)}><i aria-hidden="true"/>森林来信</button>
    {open&&<div className="forest-letter-content">
      <p>AI 只建议复查周期，不判断植物健康。生成会使用品种、形态、实际环境描述和对应养护日期及计划。</p>
      <label>建议类型<select disabled={busy||disabled} value={kind} onChange={e=>{setKind(e.target.value as ScheduledCareKind);setResult(null);setError("");}}>{Object.entries(careLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <button type="button" disabled={busy||disabled} onClick={()=>void generate()}>{busy?"正在生成…":"生成建议"}</button>
      {busy&&<button type="button" onClick={cancel}>取消</button>}
      {error&&<p role="alert">{error}</p>}
      {result&&<div aria-live="polite"><h3>{result.intervalDays===null?"信息不足，暂不建议周期":"建议每 "+result.intervalDays+" 天复查"}</h3><p>{result.reason}</p><p>观察要点：{result.observation}</p>
        {result.intervalDays!==null&&<button type="button" disabled={disabled} onClick={e=>onAdopt(result,e.currentTarget)}>填入周期编辑器</button>}</div>}
    </div>}
  </section>;
}
