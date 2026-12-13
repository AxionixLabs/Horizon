import { useEffect,useState } from "react";
import { requestJson } from "../../shared/api.js";
import type { PlantSnapshot,PlantView } from "./plant-view.js";
import { PlantHistory } from "./PlantHistory.js";

export function ArchivedPlants({actor}:{actor:string}){
  const [items,setItems]=useState<PlantView[]|null>(null),[selected,setSelected]=useState<string|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();setError("");setItems(null);
    void requestJson<PlantSnapshot>("/api/v1/plants?archived=true",{signal:controller.signal,cache:"no-store",headers:{"x-platform-actor-id":actor}}).then(snapshot=>{
      if(!controller.signal.aborted)setItems(snapshot.plants.filter(plant=>plant.archivedAt!==null));
    }).catch(cause=>{if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"读取失败");});
    return()=>controller.abort();
  },[retry,actor]);
  return <section className="plants-archive" aria-label="归档植物历史">
    {items===null&&!error&&<p role="status">正在读取归档…</p>}
    {error&&<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
    {items?.length===0&&<p>暂无归档植物</p>}
    {items?.map(plant=><div key={plant.id}><button type="button" aria-expanded={selected===plant.id} onClick={()=>setSelected(value=>value===plant.id?null:plant.id)}>{plant.name} · {plant.archivedAt?.slice(0,10)}</button>
      {selected===plant.id&&<PlantHistory key={plant.id} id={plant.id} actor={actor}/>}</div>)}
  </section>;
}
