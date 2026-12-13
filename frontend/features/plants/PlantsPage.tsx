import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import { ForestScene } from "./forest/ForestScene.js";
import { ForestPlants } from "./forest/ForestPlants.js";
import { forestEnvironment } from "./forest/environment.js";
import { careLabels, formLabels, groveIds, needsCare, plantsInGrove, type PlantSnapshot } from "./plant-view.js";
import "./plants-page.css";

export function PlantsPage() {
  const auth = useAuth();
  const [snapshot, setSnapshot] = useState<PlantSnapshot | null>(null);
  const [error,setError] = useState(""), [attempt,setAttempt] = useState(0);
  const [grove,setGrove] = useState("main"), [selected,setSelected] = useState<string | null>(null);
  const [minute,setMinute] = useState(() => Math.floor(Date.now()/60000));
  const detail = useRef<HTMLElement>(null), trigger = useRef<HTMLElement | null>(null);
  const readable = auth.permissions.includes("plants:read"), actor = auth.user?.id;
  useEffect(() => {
    if (!readable || !actor) { setSnapshot(null); return; }
    const controller = new AbortController();
    setSnapshot(null); setError("");
    void requestJson<PlantSnapshot>("/api/v1/plants", { signal:controller.signal, cache:"no-store" }).then(value => {
      if (!controller.signal.aborted) {
        if (!Array.isArray(value?.plants) || typeof value.today !== "string") throw new Error("植物数据格式无效");
        setSnapshot(value);
      }
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "读取失败"); });
    return () => controller.abort();
  },[actor,readable,attempt]);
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
  const environment = useMemo(() => forestEnvironment({instant:new Date(minute*60000),weather:"unknown"}),[minute]);
  const plants = snapshot?.plants ?? [];
  const groves = groveIds(plants);
  const activeGrove = groves.includes(grove) ? grove : "main";
  const entries = plantsInGrove(plants,activeGrove);
  const plant = entries.find(item=>item.plant.id===selected)?.plant;
  const select = (id: string, source: HTMLElement) => {
    trigger.current = source;
    setSelected(id);
  };
  const close = () => {setSelected(null); if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});};
  useEffect(() => { if (plant) detail.current?.focus({preventScroll:true}); }, [plant?.id]);
  return <section data-plant-forest className="plants-workspace" aria-labelledby="plants-title" onKeyDown={event=>{if(event.key==="Escape"&&plant){event.stopPropagation();close();}}}>
    <header className="plants-heading"><div><small>FIREFLY FOREST</small><h1 id="plants-title">萤火之森</h1></div><div className="plants-tools">
      {groves.length>1 && <label>林间空间 <select value={activeGrove} onChange={event=>{setGrove(event.target.value);setSelected(null);}}>{groves.map(id=><option key={id} value={id}>{id==="main"?"主森林":id}</option>)}</select></label>}
      <button type="button" onClick={()=>setAttempt(n=>n+1)}>刷新</button>
    </div></header>
    <div className="plants-stage">
      <ForestScene environment={environment}/>
      {snapshot && readable && <ForestPlants plants={plants} grove={activeGrove} selected={selected} environment={environment} onSelect={select}/>}
      <span className="plants-weather">深圳日照 · 天气未接入</span>
      {snapshot && entries.length===0 && <span className="plants-empty">这片林间空间尚未种植植物</span>}
    </div>
    {!snapshot && (error ? <div className="plants-state" role="alert">{error}<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></div> : <p role="status" className="plants-state">正在读取植物…</p>)}
    {snapshot && readable && <div className="plants-understory">
      {entries.length===0 && <p className="plants-accessible-empty">这片林间空间尚未种植植物</p>}
      {entries.length>0 && <nav aria-label="林间植物" className="plants-index">{entries.map(({plant:p})=><button type="button" key={p.id} aria-pressed={p.id===selected} onClick={event=>select(p.id,event.currentTarget)}>{p.name}{needsCare(p) && <span aria-label="待养护复查"> ·</span>}</button>)}</nav>}
      {plant && <section ref={detail} tabIndex={-1} className="plants-detail" aria-label={plant.name+"养护详情"}>
        <header><div><h2>{plant.name}</h2><p>{plant.species ?? "品种未记录"} · {formLabels[plant.form]}</p></div><button type="button" onClick={close} aria-label="关闭养护详情">×</button></header>
        <dl className="plants-care-grid">{(Object.keys(careLabels) as (keyof typeof careLabels)[]).map(kind=><div key={kind}><dt>{careLabels[kind]}</dt><dd>{plant.due[kind]?.dueDate ?? "未安排复查"}</dd><small>{plant.latestCare[kind] ? "最近 "+plant.latestCare[kind] : "暂无实际记录"}{plant.due[kind] && plant.due[kind]!.daysRemaining<=0 ? " · 待复查":""}</small></div>)}</dl>
        {plant.environment && <p>{plant.environment}</p>}{plant.notes && <p>{plant.notes}</p>}
      </section>}
    </div>}
    <footer className="plants-footer"><span>致敬 Iris · 萤火之森</span><a href="#tasks">返回任务管理</a></footer>
  </section>;
}
