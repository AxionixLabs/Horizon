import { useEffect,useState } from "react";
import type { CareRecord } from "../../../src/plants/types.js";
import { readPlantRecords } from "./plant-api.js";
import { careLabels } from "./plant-view.js";
const labels={...careLabels,observe:"观察"} as const;
export function PlantHistory({id,actor}:{id:string;actor:string}) {
  const [records,setRecords]=useState<CareRecord[]>([]),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setError("");
    void readPlantRecords(id,offset,controller.signal,actor).then(page=>{if(!controller.signal.aborted){setRecords(current=>offset===0?page.records:[...current,...page.records.filter(record=>!current.some(r=>r.id===record.id))]);setNext(page.nextOffset);}}).catch(cause=>{if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"读取失败");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[id,offset,retry,actor]);
  return <section className="plants-history" aria-label="养护历史"><h3>养护历史</h3>
    {records.map(record=><article key={record.id}><time>{record.date}</time><strong>{labels[record.kind]}</strong>{record.notes&&<p>{record.notes}</p>}</article>)}
    {loading&&<p role="status">正在读取…</p>}{!loading&&!error&&records.length===0&&<p>暂无养护记录</p>}
    {error&&<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
    {next!==null&&!loading&&!error&&<button type="button" onClick={()=>setOffset(next)}>更多记录</button>}
  </section>;
}
