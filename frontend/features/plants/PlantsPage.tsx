import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth,PermissionLocked } from "../../app/auth.js";
import { parsePlantSnapshot,parsePlantReceipt,mustClearPlantSnapshot } from "./plant-snapshot-contract.js";
import { ApiError,requestJson } from "../../shared/api.js";
import { shenzhenDayKey } from "./plant-view.js";
import { CanopyBusinessScene,useCanopyBusinessScene } from "./forest/CanopyBusinessScene.js";
import { activeForestProjection,forestPlantSite } from "./forest/forest-projection.js";
import { ForestScene } from "./forest/ForestScene.js";
import { ForestPlants } from "./forest/ForestPlants.js";
import { forestAttention,updateForestAttention,type ForestAttentionKind,type ForestAttentionState } from "./forest/forest-interaction.js";
import { ForestFocus } from "./forest/ForestFocus.js";
import { forestEnvironment } from "./forest/environment.js";
import { careLabels, formLabels, groveIds, needsCare, plantsInGrove, type PlantSnapshot } from "./plant-view.js";
import { PlantEditor,type PlantEdit } from "./PlantEditor.js";
import { useForestClimate } from "./use-forest-climate.js";
import { ForestLetter } from "./ForestLetter.js";
import { PlantHistory } from "./PlantHistory.js";
import { ArchivedPlants } from "./ArchivedPlants.js";
import { writePlant,type PlantWrite } from "./plant-api.js";
import { PLANTING_SITES,FOREST_VIEW } from "./forest/composition.js";
import "./plants-page.css";

function canRestoreFocus(element:HTMLElement|null):element is HTMLElement {
  return Boolean(element?.isConnected&&element.getClientRects().length&&!element.matches(":disabled")&&getComputedStyle(element).visibility==="visible");
}

export function PlantsPage() {
  const auth=useAuth();
  if(!auth.user||!auth.permissions.includes("plants:read"))return <PermissionLocked/>;
  return <PlantsWorkspace key={auth.user.id}/>;
}

function PlantsWorkspace() {
  const auth = useAuth();
  const [snapshot, setSnapshot] = useState<PlantSnapshot | null>(null);
  const [error,setError] = useState(""), [attempt,setAttempt] = useState(0),[reading,setReading]=useState(true);
  const [grove,setGrove] = useState("main"), [selected,setSelected] = useState<string | null>(null);
  const [edit,setEdit]=useState<PlantEdit|null>(null),[busy,setBusy]=useState(false),[history,setHistory]=useState(false),[saved,setSaved]=useState<{id:string;nonce:number}|null>(null),[archived,setArchived]=useState(false);
  const [attentionState,setAttentionState]=useState<ForestAttentionState>({scope:"",targets:{}});
  const [canopyRequested,setCanopyRequested]=useState(false);
  const canopy=useCanopyBusinessScene(canopyRequested);
  const projection=activeForestProjection(canopyRequested,canopy.status);
  const [pulse,setPulse]=useState<{id:string;nonce:number}|null>(null);
  const [minute,setMinute] = useState(() => Math.floor(Date.now()/60000));
  const detail = useRef<HTMLElement>(null), trigger = useRef<HTMLElement | null>(null),editorTrigger=useRef<HTMLElement|null>(null),addButton=useRef<HTMLButtonElement>(null),index=useRef<HTMLElement>(null),refreshButton=useRef<HTMLButtonElement>(null);
  const readable = auth.permissions.includes("plants:read"), actor = auth.user?.id;
  const manage=readable&&auth.permissions.includes("plants:manage"),care=readable&&auth.permissions.includes("plants:care");
  const dayKey=shenzhenDayKey(minute*60000);
  // 编辑/提交期间不替换快照；结束后追赶已经跨越的深圳业务日。
  const [readDay,setReadDay]=useState(dayKey);
  useEffect(()=>{if(!busy&&!edit&&readDay!==dayKey)setReadDay(dayKey);},[busy,edit,readDay,dayKey]);
  useEffect(() => {
    if (!readable || !actor) { setSnapshot(null); return; }
    const controller = new AbortController();
    setError("");setReading(true);
    void requestJson<unknown>("/api/v1/plants", { signal:controller.signal, cache:"no-store",headers:{"x-platform-actor-id":actor} }).then(value => {
      if (!controller.signal.aborted) {
        setSnapshot(parsePlantSnapshot(value));
      }
    }).catch(cause => { if (!controller.signal.aborted) {
      if(cause instanceof ApiError&&mustClearPlantSnapshot(cause.status)){setSnapshot(null);setSelected(null);setEdit(null);setHistory(false);setSaved(null);setPulse(null);setArchived(false);}
      setError(cause instanceof Error ? cause.message : "读取失败");
    } }).finally(()=>{if(!controller.signal.aborted)setReading(false);});
    return () => controller.abort();
  },[actor,readable,attempt,readDay]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const now = Date.now();
      setMinute(Math.floor(now/60000));
      timer=setTimeout(update,60000-now%60000+30);
    };
    document.addEventListener("visibilitychange",update); update();
    return () => {clearTimeout(timer);document.removeEventListener("visibilitychange",update);};
  },[]);
  const climate=useForestClimate(readable?actor:undefined,minute);
  const weather=climate.sample?.weather??"unknown",cloud=climate.sample?.cloud??null;
  const environment = useMemo(() => forestEnvironment({instant:new Date(minute*60000),weather,cloudCover:cloud}),[minute,weather,cloud]);
  const climateLabel=climate.status==="unconfigured"?"天气未配置":climate.status==="unavailable"?"天气暂不可用":climate.status==="stale"?"天气缓存": "当前天气";
  const weatherLabel={clear:"晴",cloudy:"多云",overcast:"阴",rain:"雨",fog:"雾",unknown:"未映射"}[weather];
  const plants = snapshot?.plants ?? [];
  const groves = groveIds(plants);
  const activeGrove = groves.includes(grove) ? grove : "main";
  const entries = plantsInGrove(plants,activeGrove);
  const attentionScope=activeGrove+":"+projection;
  const attention=forestAttention(attentionState,attentionScope,entries.map(({plant})=>plant.id),!!edit||busy);
  const onAttention=(kind:ForestAttentionKind,id:string,active:boolean)=>setAttentionState(current=>updateForestAttention(current,attentionScope,kind,id,active));
  useEffect(()=>{setAttentionState({scope:attentionScope,targets:{}});},[attentionScope,edit,busy]);
  useEffect(()=>{const clear=()=>setAttentionState({scope:attentionScope,targets:{}});const hidden=()=>{if(document.hidden)clear();};window.addEventListener("blur",clear);document.addEventListener("visibilitychange",hidden);return()=>{window.removeEventListener("blur",clear);document.removeEventListener("visibilitychange",hidden);};},[attentionScope]);
  const plant = entries.find(item=>item.plant.id===selected)?.plant;
  useEffect(()=>{if(snapshot&&selected&&!plant){setSelected(null);setHistory(false);setSaved(null);setPulse(null);}},[snapshot,selected,plant]);
  const select = (id: string, source: HTMLElement) => {
    if(edit||busy||selected===id)return;
    setHistory(false);setSaved(null);setPulse(null);trigger.current = source;
    setSelected(id);
  };
  const close = () => {if(edit||busy)return;setHistory(false);setSaved(null);setPulse(null);setSelected(null); const fallback=index.current?.querySelector<HTMLElement>('[aria-pressed="true"]')??null;
    const target=[trigger.current,fallback,addButton.current,refreshButton.current].find(canRestoreFocus);target?.focus({preventScroll:true});};
  useEffect(() => { if (plant && !edit) detail.current?.focus({preventScroll:true}); }, [plant?.id]);
  useEffect(()=>{
    if(!pulse)return;
    const clear=()=>setPulse(current=>current?.nonce===pulse.nonce?null:current);
    const timer=setTimeout(clear,1150);
    const visibility=()=>{if(document.hidden)clear();};
    document.addEventListener("visibilitychange",visibility);
    return()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",visibility);};
  },[pulse]);
  const selectedSite=entries.find(item=>item.plant.id===plant?.id)?.site;
  const site=selectedSite?forestPlantSite(selectedSite.id,projection):undefined;
  const free=PLANTING_SITES.find(site=>!entries.some(item=>item.site.id===site.id));
  const add=(source:HTMLElement)=>{if(manage&&snapshot&&!edit&&!busy&&!reading&&!error&&readDay===dayKey){setPulse(null);setSaved(null);editorTrigger.current=source;setArchived(false);setEdit({kind:"create",grove:activeGrove,site:free?.id??PLANTING_SITES[0].id});}};
  const open=(kind:"configure"|"care"|"plan"|"archive",source:HTMLElement)=>{if(plant&&!edit&&!busy&&!reading&&!error&&readDay===dayKey){setPulse(null);setSaved(null);editorTrigger.current=source;setArchived(false);setEdit({kind,plant});}};
  const save=async(write:PlantWrite)=>{
    if(!actor||!readable||reading||error||((write.kind==="care"||write.kind==="plan")?!care:!manage))throw new Error("当前操作权限已撤回");
    const updated=parsePlantReceipt(await writePlant(actor,write),write);
    setSnapshot(current=>current?{...current,plants:[...current.plants.filter(p=>p.id!==updated.id),...(!updated.archivedAt?[updated]:[])]}:current);
    const receipt={id:updated.id,nonce:Date.now()};
    setSaved(receipt);setPulse(updated.archivedAt||document.hidden?null:receipt);setEdit(null);
    if(updated.archivedAt){setSelected(null);setHistory(false);}else{setGrove(updated.location.groveId);setSelected(updated.id);}
  };
  const closeEditor=()=>{if(!busy)setEdit(null);};
  useEffect(()=>{
    if(edit||busy||!editorTrigger.current)return;
    const source=editorTrigger.current;editorTrigger.current=null;
    // 林间快捷入口可能已重建；保存、归档后回到仍然可用的控制。
    [source,detail.current,addButton.current,refreshButton.current].find(canRestoreFocus)?.focus({preventScroll:true});
  },[edit,busy]);
  return <section data-plant-forest data-forest-projection={projection} className="plants-workspace" aria-labelledby="plants-title" onKeyDown={event=>{if(event.key==="Escape"&&(plant||edit)){event.stopPropagation();if(edit)closeEditor();else close();}}}>
    <header className="plants-heading"><div><small>FIREFLY FOREST</small><h1 id="plants-title">萤火之森</h1></div><div className="plants-tools">
      <button type="button" aria-pressed={canopyRequested} disabled={!!edit||busy} onClick={()=>{setPulse(null);setCanopyRequested(value=>!value);}}>新森林试用</button>
      {groves.length>1 && <label>林间空间 <select disabled={!!edit||busy} value={activeGrove} onChange={event=>{setGrove(event.target.value);setSelected(null);setHistory(false);setSaved(null);setPulse(null);}}>{groves.map(id=><option key={id} value={id}>{id==="main"?"主森林":id}</option>)}</select></label>}
      {manage&&snapshot&&<button type="button" ref={addButton} disabled={!!edit||busy||reading||!!error||readDay!==dayKey} onClick={event=>add(event.currentTarget)}>种植</button>}<button type="button" ref={refreshButton} disabled={!!edit||busy} onClick={()=>{setHistory(false);setSaved(null);setPulse(null);setReading(true);setAttempt(n=>n+1);}}>刷新</button>
    </div></header>
    {canopyRequested&&canopy.status!=="ready"&&<p className="plants-scene-status" role="status">{canopy.status==="failed"?"新森林素材不可用，已保留原森林。关闭试用后可重新开启。":"正在准备新森林，当前保留原森林。"}</p>}
    <div className="plants-stage" data-forest-projection={projection}>
      {projection==="canopy"?<CanopyBusinessScene plants={plants} grove={activeGrove} environment={environment} onError={canopy.fail} selected={plant?.id??null} attention={attention}/>:<ForestScene environment={environment}/>}
      <ForestFocus key={projection} site={site} visible={Boolean(snapshot&&readable&&plant)}/>
      {snapshot && readable && <ForestPlants plants={plants} grove={activeGrove} selected={selected} environment={environment} onSelect={select} disabled={!!edit||busy} saved={pulse} projection={projection} onAttention={onAttention}/>}
      {plant&&site&&!edit&&!busy&&!reading&&!error&&readDay===dayKey&&(care||manage)&&<div className="forest-local-actions" data-side={site.x<FOREST_VIEW.width/2?"right":"left"} style={{left:(site.x+(site.x<FOREST_VIEW.width/2?site.rx:-site.rx))/FOREST_VIEW.width*100+"%",top:site.y/FOREST_VIEW.height*100+"%"}} aria-label="林间操作"><div className="forest-local-content">
        {care&&<button type="button" aria-label="在林间登记养护" onClick={event=>open("care",event.currentTarget)}>养护</button>}{manage&&<button type="button" aria-label="在林间调整植物" onClick={event=>open("configure",event.currentTarget)}>配置</button>}
      </div></div>}
      <span className="plants-weather" title={climate.sample?"城市天气数据时间："+new Date(climate.sample.dataAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})+" · 来源 OpenWeather；非室内观测":"深圳日照独立计算，未使用实况天气"}>深圳 · {climateLabel}{climate.sample?" · "+weatherLabel+" · OpenWeather":""}</span>
      {snapshot && entries.length===0 && <span className="plants-empty">这片林间空间尚未种植植物</span>}
    </div>
    {snapshot&&error&&<p className="plants-state" role="alert">刷新失败，当前为上次读取的数据：{error}</p>}
    {!snapshot && (error ? <div className="plants-state" role="alert">{error}<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></div> : <p role="status" className="plants-state">正在读取植物…</p>)}
    {snapshot && readable && <div className="plants-understory">
      {entries.length===0 && <p className="plants-accessible-empty">这片林间空间尚未种植植物</p>}
      {entries.length>0 && <nav ref={index} aria-label="林间植物" className="plants-index">{entries.map(({plant:p})=><button type="button" key={p.id} aria-pressed={p.id===selected} disabled={!!edit||busy} onClick={event=>select(p.id,event.currentTarget)}>{p.name}{needsCare(p) && <span aria-label="待养护复查"> ·</span>}</button>)}</nav>}
      <div className="plants-interaction-slot">
      {plant && <section hidden={!!edit} ref={detail} tabIndex={-1} className="plants-detail" aria-label={plant.name+"养护详情"}>
        <header><div><h2>{plant.name}</h2><p>{plant.species ?? "品种未记录"} · {formLabels[plant.form]}</p></div><button type="button" disabled={!!edit||busy} onClick={close} aria-label="关闭养护详情">×</button></header>
        <dl className="plants-care-grid">{(Object.keys(careLabels) as (keyof typeof careLabels)[]).map(kind=><div key={kind}><dt>{careLabels[kind]}</dt><dd>{plant.due[kind]?.dueDate ?? "未安排复查"}</dd><small>{plant.latestCare[kind] ? "最近 "+plant.latestCare[kind] : "暂无实际记录"}{plant.due[kind] && plant.due[kind]!.daysRemaining<=0 ? " · 待复查":""}</small></div>)}</dl>
        {plant.environment && <p>{plant.environment}</p>}{plant.notes && <p>{plant.notes}</p>}
        <div className="plants-detail-actions">
          {care&&<><button type="button" disabled={!!edit||busy||reading||!!error||readDay!==dayKey} onClick={event=>open("care",event.currentTarget)}>登记养护</button><button type="button" disabled={!!edit||busy||reading||!!error||readDay!==dayKey} onClick={event=>open("plan",event.currentTarget)}>维护周期</button></>}
          {manage&&<><button type="button" disabled={!!edit||busy||reading||!!error||readDay!==dayKey} onClick={event=>open("configure",event.currentTarget)}>调整植物</button><button type="button" disabled={!!edit||busy||reading||!!error||readDay!==dayKey} onClick={event=>open("archive",event.currentTarget)}>归档植物</button></>}
          <button type="button" aria-expanded={history} onClick={()=>setHistory(value=>!value)}>养护历史</button>
        </div>
        {care&&actor&&<ForestLetter key={plant.id+":"+plant.revision} plant={plant} actor={actor} disabled={!!edit||busy||reading||!!error||readDay!==dayKey} onAdopt={(suggestion,source)=>{if(!edit&&!busy&&!reading&&!error&&readDay===dayKey&&suggestion.plantId===plant.id&&suggestion.revision===plant.revision&&suggestion.intervalDays!==null){editorTrigger.current=source;setEdit({kind:"plan",plant,suggestion});}}}/>}
        {history&&<PlantHistory key={plant.id+":"+plant.revision} id={plant.id} actor={actor!}/>}
      </section>}
      {edit&&<PlantEditor key={edit.kind+":"+(edit.kind==="create"?edit.grove:edit.plant.id)} edit={edit} plants={plants} today={snapshot.today} allowed={edit.kind==="care"||edit.kind==="plan"?care:manage} onWrite={save} onClose={closeEditor} busy={busy} onBusy={setBusy}/>}
      {saved&&<p className="plants-saved" role="status">已保存</p>}
      </div>
    </div>}
    <footer className="plants-footer"><span>致敬 Iris · 萤火之森</span>{readable&&snapshot&&<button type="button" disabled={!!edit||busy} aria-expanded={archived} onClick={()=>setArchived(value=>!value)}>归档历史</button>}<a href="#tasks">返回任务管理</a></footer>
    {archived&&readable&&snapshot&&<ArchivedPlants actor={actor!}/>}
  </section>;
}
