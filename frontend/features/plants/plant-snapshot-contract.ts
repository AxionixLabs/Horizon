import type { PlantSnapshot,PlantView } from "./plant-view.js";
import type { PlantWrite } from "./plant-api.js";
import { isPlantingSiteId } from "../../../src/plants/location.js";
import { SCHEDULED_CARE_KINDS,CARE_KINDS } from "../../../src/plants/types.js";

function object(value:unknown):value is Record<string,unknown>{
  return value!==null&&typeof value==="object"&&!Array.isArray(value);
}
function day(value:unknown):value is string{
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=Date.parse(value+"T00:00:00Z");
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
function instant(value:unknown):boolean{return typeof value==="string"&&Number.isFinite(Date.parse(value));}
function uuid(value:unknown):value is string{return typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);}
export function isPlantView(value:unknown):value is PlantView{
  if(!object(value)||!uuid(value.id)||typeof value.revision!=="number"||!Number.isSafeInteger(value.revision)||value.revision<1||
    typeof value.name!=="string"||!value.name.trim()||!(value.species===null||typeof value.species==="string")||
    !["broadleaf","fern","flower","succulent","other"].includes(String(value.form))||typeof value.form!=="string"||
    !object(value.location)||typeof value.location.groveId!=="string"||!/^[a-z0-9][a-z0-9-]{0,39}$/.test(value.location.groveId)||!isPlantingSiteId(value.location.siteId)||
    typeof value.environment!=="string"||typeof value.notes!=="string"||!instant(value.createdAt)||!instant(value.updatedAt)||!(value.archivedAt===null||instant(value.archivedAt))||
    !object(value.plans)||!object(value.latestCare)||!object(value.due))return false;
  for(const kind of SCHEDULED_CARE_KINDS){
    const plan=value.plans[kind],due=value.due[kind];
    if(plan!==undefined&&(!object(plan)||typeof plan.intervalDays!=="number"||!Number.isInteger(plan.intervalDays)||plan.intervalDays<1||plan.intervalDays>3660||!(plan.anchorDate===null||day(plan.anchorDate))))return false;
    if(due!==null&&(!object(due)||!day(due.dueDate)||typeof due.daysRemaining!=="number"||!Number.isSafeInteger(due.daysRemaining)||due.status!==(due.daysRemaining<0?"overdue":due.daysRemaining===0?"today":"upcoming")))return false;
  }
  return CARE_KINDS.every(kind=>value.latestCare!==null&&object(value.latestCare)&&(value.latestCare[kind]===undefined||day(value.latestCare[kind])));
}
export function parsePlantSnapshot(value:unknown):PlantSnapshot{
  if(!object(value)||!day(value.today)||!Array.isArray(value.plants))throw new Error("植物数据格式无效");
  const ids=new Set<string>(),locations=new Set<string>(),plants:PlantView[]=[];
  for(const plant of value.plants){
    if(!isPlantView(plant)||plant.archivedAt!==null||ids.has(plant.id))throw new Error("植物数据格式无效");
    const key=plant.location.groveId+":"+plant.location.siteId;
    if(locations.has(key))throw new Error("植物位置重复，拒绝更新快照");
    ids.add(plant.id);locations.add(key);plants.push(plant);
  }
  return {today:value.today,plants};
}
export function parsePlantReceipt(value:unknown,write:PlantWrite):PlantView{
  if(!isPlantView(value)||value.id!==write.id||value.revision<(write.kind==="create"?1:write.revision+1)||((write.kind==="archive")!==Boolean(value.archivedAt)))throw new Error("保存回执无效，请重新读取确认");
  return value;
}
export function mustClearPlantSnapshot(status:number|undefined){return status===401||status===403||status===409;}
