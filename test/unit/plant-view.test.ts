import assert from "node:assert/strict";
import test from "node:test";
import { newPlant } from "../../src/plants/model.js";
import { groveIds, needsCare, plantsInGrove, type PlantView } from "../../frontend/features/plants/plant-view.js";
const plant = (id: string, groveId: string, siteId: string): PlantView => ({ ...newPlant(id,{name:"绿萝",species:null,form:"broadleaf",location:{groveId,siteId},environment:"",notes:""},new Date("2026-12-14T00:00:00Z")),due:{water:null,fertilize:null,prune:null,repot:null} });
test("空间隔离、固定种植位、不生成虚构植物",()=>{
  const a=plant("10000000-0000-4000-8000-000000000001","main","near-left"), b=plant("10000000-0000-4000-8000-000000000002","grove-b","near-left");
  assert.deepEqual(groveIds([b,a]),["main","grove-b"]);
  assert.deepEqual(plantsInGrove([b,a],"main").map(x=>x.plant.id),[a.id]);
  assert.equal(plantsInGrove([],"main").length,0);
  assert.equal(needsCare(a),false);
  a.due.water={dueDate:"2026-12-14",status:"today",daysRemaining:0};
  assert.equal(needsCare(a),true);
});
