import { useEffect,useRef,useState,type FormEvent } from "react";
import type { CareKind,PlantConfig,ScheduledCareKind } from "../../../src/plants/types.js";
import type { PlantSuggestion } from "../../../src/plants/suggestion-types.js";
import type { PlantingSiteId } from "../../../src/plants/location.js";
import { createClientUuid } from "../../shared/client-id.js";
import { ApiError } from "../../shared/api.js";
import { PLANTING_SITES } from "./forest/composition.js";
import { careLabels,formLabels,type PlantView } from "./plant-view.js";
import { type PlantWrite } from "./plant-api.js";

export type PlantEdit =
  | {kind:"create";grove:string;site:PlantingSiteId}
  | {kind:"configure"|"care"|"plan"|"archive";plant:PlantView;suggestion?:PlantSuggestion};
const labels={...careLabels,observe:"观察"} as const;
const editTitles={create:"种植植物",configure:"调整植物",care:"登记养护",plan:"维护周期",archive:"归档植物"} as const;
export function PlantEditor({edit,plants,today,allowed,onWrite,onClose,busy,onBusy}:{edit:PlantEdit;plants:readonly PlantView[];today:string;allowed:boolean;onWrite:(write:PlantWrite)=>Promise<void>;onClose:()=>void;busy:boolean;onBusy:(busy:boolean)=>void}) {
  const plant=edit.kind==="create"?null:edit.plant;
  const initial:PlantConfig=plant?{name:plant.name,species:plant.species,form:plant.form,location:{...plant.location},environment:plant.environment,notes:plant.notes}:{name:"",species:null,form:"broadleaf",location:{groveId:edit.kind==="create"?edit.grove:"main",siteId:edit.kind==="create"?edit.site:"fern-bank"},environment:"",notes:""};
  const suggestion=edit.kind==="plan"?edit.suggestion:undefined;
  const initialKind=suggestion?.kind??"water";
  const [config,setConfig]=useState(initial),[kind,setKind]=useState<CareKind>("water"),[planKind,setPlanKind]=useState<ScheduledCareKind>(initialKind);
  const [interval,setInterval]=useState(String(suggestion?.intervalDays??plant?.plans[initialKind]?.intervalDays??"")),[anchor,setAnchor]=useState(plant?.plans[initialKind]?.anchorDate??"");
  const [date,setDate]=useState(today),[notes,setNotes]=useState(""),[confirm,setConfirm]=useState(false);
  const [error,setError]=useState(""),[blocked,setBlocked]=useState(false);
  const [id]=useState(createClientUuid),lock=useRef(false),editor=useRef<HTMLElement>(null);
  useEffect(()=>{editor.current?.focus();},[]);
  const occupied=(site:PlantingSiteId)=>plants.some(p=>!p.archivedAt&&p.id!==plant?.id&&p.location.groveId===config.location.groveId&&p.location.siteId===site);
  const update=<K extends keyof PlantConfig>(key:K,value:PlantConfig[K])=>setConfig(c=>({...c,[key]:value}));
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(lock.current||blocked||!allowed)return;
    let write:PlantWrite;
    if(edit.kind==="create"||edit.kind==="configure"){
      if(!config.name.trim()||occupied(config.location.siteId)){setError("请填写名称并选择空闲位置");return;}
      write=edit.kind==="create"?{kind:"create",id,config}:{kind:"configure",id:edit.plant.id,revision:edit.plant.revision,config};
    }else if(edit.kind==="care"){write={kind:"care",id:edit.plant.id,revision:edit.plant.revision,record:{id,kind,date,notes}};}
    else if(edit.kind==="plan"){
      const days=Number(interval);
      if(interval!==""&&(!Number.isInteger(days)||days<1||days>3660)){setError("周期须为 1—3660 天的整数");return;}
      write={kind:"plan",id:edit.plant.id,revision:edit.plant.revision,careKind:planKind,plan:interval===""?null:{intervalDays:days,anchorDate:anchor||null}};
    }else{if(!confirm)return;write={kind:"archive",id:edit.plant.id,revision:edit.plant.revision};}
    lock.current=true;onBusy(true);setError("");
    try{await onWrite(write);}
    catch(cause){
      const uncertain=!(cause instanceof ApiError)||cause.status===undefined||cause.status===409||cause.status>=500||cause.status===401||cause.status===403;
      setBlocked(uncertain);
      setError((cause instanceof Error?cause.message:"操作失败")+(uncertain?"。请先复制需要保留的填写内容，关闭编辑后刷新确认；禁止直接重复提交。":""));
    }finally{lock.current=false;onBusy(false);}
  };
  return <section ref={editor} tabIndex={-1} className="plants-editor" aria-label={editTitles[edit.kind]}>
    <header><h2>{editTitles[edit.kind]}{plant?" · "+plant.name:""}</h2><button type="button" disabled={busy} onClick={onClose} aria-label="关闭编辑">×</button></header>
    <form onSubmit={event=>void submit(event)} aria-busy={busy}>
      <fieldset disabled={busy||!allowed}>
        {(edit.kind==="create"||edit.kind==="configure")&&<>
          <label>植物名称<input required maxLength={80} value={config.name} onChange={e=>update("name",e.target.value)}/></label>
          <label>品种<input maxLength={120} value={config.species??""} onChange={e=>update("species",e.target.value||null)}/></label>
          <label>形态<select value={config.form} onChange={e=>update("form",e.target.value as PlantConfig["form"])}>{Object.entries(formLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>林间空间<input required pattern={"[a-z0-9][a-z0-9\\-]{0,39}"} maxLength={40} value={config.location.groveId} onChange={e=>update("location",{...config.location,groveId:e.target.value})}/></label>
          <label>种植位置<select value={config.location.siteId} onChange={e=>update("location",{...config.location,siteId:e.target.value as PlantingSiteId})}>{PLANTING_SITES.map((site,i)=><option key={site.id} value={site.id} disabled={occupied(site.id)}>位置 {i+1}{occupied(site.id)?" · 已占用":""}</option>)}</select></label>
          <label>实际环境<textarea maxLength={1000} value={config.environment} onChange={e=>update("environment",e.target.value)}/></label>
          <label>备注<textarea maxLength={2000} value={config.notes} onChange={e=>update("notes",e.target.value)}/></label>
        </>}
        {edit.kind==="care"&&<>
          <label>养护类型<select value={kind} onChange={e=>setKind(e.target.value as CareKind)}>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>实际日期<input type="date" required max={today} value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label>养护备注<textarea maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
        </>}
        {edit.kind==="plan"&&<>
          <label>养护类型<select value={planKind} onChange={e=>{const value=e.target.value as ScheduledCareKind;setPlanKind(value);setInterval(String(plant?.plans[value]?.intervalDays??""));setAnchor(plant?.plans[value]?.anchorDate??"");}}>{Object.entries(careLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>复查周期（天）<input type="number" min={1} max={3660} step={1} placeholder="留空取消计划" value={interval} onChange={e=>setInterval(e.target.value)}/></label>
          <label>基准日期<input type="date" max={today} value={anchor} onChange={e=>setAnchor(e.target.value)}/></label>
          <p>{suggestion?"AI 建议已预填，请人工检查后保存；基准日期未自动修改。":"只安排复查；是否养护应根据真实植物情况决定。"}</p>
        </>}
        {edit.kind==="archive"&&<label className="plants-confirm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>归档后释放位置，保留历史记录。</label>}
        <button type="submit" disabled={blocked||(edit.kind==="archive"&&!confirm)}>{busy?"正在保存…":edit.kind==="archive"?"确认归档":"保存"}</button>
      </fieldset>
      {!allowed&&<p role="alert">当前操作权限已撤回。</p>}
      {error&&<p role="alert">{error}</p>}
    </form>
  </section>;
}
