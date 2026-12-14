import assert from "node:assert/strict";
import test from "node:test";
import { parsePlantSnapshot,parsePlantReceipt,mustClearPlantSnapshot } from "../../frontend/features/plants/plant-snapshot-contract.js";
const id="10000000-0000-4000-8000-000000000001";
const p={id,revision:1,name:"绿萝",species:null,form:"broadleaf",location:{groveId:"main",siteId:"near-left"},environment:"",notes:"",createdAt:"2026-12-14T00:00:00Z",updatedAt:"2026-12-14T00:00:00Z",archivedAt:null,plans:{},latestCare:{},due:{water:null,fertilize:null,prune:null,repot:null}};
const snapshot=(plants:unknown[])=>({today:"2026-12-14",plants});
test("快照拒绝异常投影、重复 ID/位置、归档植株及不完整日历",()=>{
  assert.deepEqual(parsePlantSnapshot(snapshot([p])).plants,[p]);
  for(const bad of [null,{...p,form:"unknown"},{...p,location:{...p.location,siteId:"unknown"}},{...p,due:{}},{...p,latestCare:null},{...p,archivedAt:p.createdAt},{...p,revision:0}])assert.throws(()=>parsePlantSnapshot(snapshot([bad])));
  assert.throws(()=>parsePlantSnapshot(snapshot([p,p])));
  assert.throws(()=>parsePlantSnapshot(snapshot([p,{...p,id:"10000000-0000-4000-8000-000000000002"}])));
  assert.throws(()=>parsePlantSnapshot({...snapshot([]),today:"2026-02-30"}));
});
test("写入回执拒绝错误 ID、旧版本和不匹配归档状态；鉴权失败清空旧快照",()=>{
  const write={kind:"archive",id,revision:1} as const;
  const receipt={...p,revision:2,archivedAt:p.createdAt};
  assert.deepEqual(parsePlantReceipt(receipt,write),receipt);
  for(const bad of [p,{...receipt,revision:1},{...receipt,id:"10000000-0000-4000-8000-000000000002"},{...receipt,due:null}])assert.throws(()=>parsePlantReceipt(bad,write));
  for(const status of [401,403,409])assert.equal(mustClearPlantSnapshot(status),true);
  for(const status of [undefined,500,503])assert.equal(mustClearPlantSnapshot(status),false);
});
