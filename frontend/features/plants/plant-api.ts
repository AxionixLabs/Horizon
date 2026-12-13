import type { CareRecord, CareRecordInput, CarePlan, PlantConfig, ScheduledCareKind } from "../../../src/plants/types.js";
import { requestJson } from "../../shared/api.js";
import type { PlantView } from "./plant-view.js";

const base = "/api/v1/plants";
export type PlantWrite =
  | { kind:"create"; id:string; config:PlantConfig }
  | { kind:"configure"; id:string; revision:number; config:PlantConfig }
  | { kind:"care"; id:string; revision:number; record:CareRecordInput }
  | { kind:"plan"; id:string; revision:number; careKind:ScheduledCareKind; plan:CarePlan|null }
  | { kind:"archive"; id:string; revision:number };

export async function writePlant(actor:string, write:PlantWrite):Promise<PlantView> {
  const options = (method:string, body:unknown) => ({method, headers:{"x-platform-actor-id":actor}, body:JSON.stringify(body)});
  if(write.kind==="create") return requestJson<PlantView>(base,options("POST",{id:write.id,config:write.config}));
  const path=base+"/"+encodeURIComponent(write.id);
  if(write.kind==="configure") return requestJson<PlantView>(path,options("PATCH",{revision:write.revision,config:write.config}));
  if(write.kind==="archive") return requestJson<PlantView>(path+"/archive",options("POST",{revision:write.revision}));
  if(write.kind==="plan") return requestJson<PlantView>(path+"/plans/"+write.careKind,options("PUT",{revision:write.revision,plan:write.plan}));
  return (await requestJson<{plant:PlantView;record:CareRecord;replay:boolean}>(path+"/care-records",options("POST",{revision:write.revision,record:write.record}))).plant;
}
export function readPlantRecords(id:string,offset:number,signal:AbortSignal,actor:string) {
  return requestJson<{records:CareRecord[];nextOffset:number|null}>(base+"/"+encodeURIComponent(id)+"/care-records?limit=20&offset="+offset,{signal,cache:"no-store",headers:{"x-platform-actor-id":actor}});
}
