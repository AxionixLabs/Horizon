import assert from "node:assert/strict";
import test from "node:test";
import type { ApiPrincipal } from "../../src/core/http-routes.js";
import { newPlant,configurePlant } from "../../src/plants/model.js";
import { InMemoryPlantRepository } from "../../src/plants/repository.js";
import { PlantSuggestionService,parseSuggestion,PlantSuggestionError } from "../../src/plants/suggestion.js";
const actor:ApiPrincipal={kind:"user",id:"member",roles:["member"],groups:[],permissions:["plants:read","plants:care"]};
const id="10000000-0000-4000-8000-000000000001",now=new Date("2026-12-14T02:00:00+08:00");
const config={name:"内部名称",species:"绿萝",form:"broadleaf",location:{groveId:"main",siteId:"fern-bank"},environment:"室内散射光",notes:"不应上传"};
const output={intervalDays:7,reason:"建议定期复查",observation:"观察盆土干湿"};
const result={id:"response",model:"test",apiStyle:"responses" as const,text:JSON.stringify(output)};
test("拒绝额外字段、错误周期、空文字与非 JSON；允许信息不足",()=>{
  assert.deepEqual(parseSuggestion(JSON.stringify(output)),output);
  assert.equal(parseSuggestion(JSON.stringify({...output,intervalDays:null})).intervalDays,null);
  for(const bad of [{...output,intervalDays:0},{...output,intervalDays:1.2},{...output,intervalDays:3661},{...output,reason:" "},{...output,extra:true}])assert.throws(()=>parseSuggestion(JSON.stringify(bad)),PlantSuggestionError);
  assert.throws(()=>parseSuggestion("not json"),PlantSuggestionError);
});
test("默认关闭、独立授权、最少事实及不写入养护计划",async()=>{
  const repo=new InMemoryPlantRepository();await repo.create(newPlant(id,config,now));
  let enabled=false,calls=0;
  const service=new PlantSuggestionService(repo,{enabled:async()=>enabled,resolvePrincipal:async()=>actor,maxInputChars:32000,maxOutputTokens:2048,model:async input=>{calls++;assert.ok(input.input.includes("室内散射光"));for(const secret of ["内部名称","不应上传","fern-bank","member"])assert.ok(!input.input.includes(secret));return result;}});
  const request={kind:"water",revision:1};
  assert.deepEqual(await service.status(actor),{enabled:false});
  await assert.rejects(service.suggest(actor,id,request),/尚未启用/);
  enabled=true;
  await assert.rejects(service.suggest({...actor,permissions:["plants:read"]},id,request),/权限/);
  assert.equal(calls,0);
  const suggestion=await service.suggest(actor,id,request);assert.equal(suggestion.intervalDays,7);
  assert.equal(suggestion.revision,1);assert.deepEqual((await repo.find(id))?.plans,{});
  assert.equal((await repo.records(id)).length,0);
});
test("拒绝生成期间撤权、关闭能力与植物修订变化",async()=>{
  for(const mode of ["permission","enabled","revision"]){
    const repo=new InMemoryPlantRepository();await repo.create(newPlant(id,config,now));
    let enabled=true,principal:ApiPrincipal|undefined=actor;
    const service=new PlantSuggestionService(repo,{enabled:async()=>enabled,resolvePrincipal:async()=>principal,maxInputChars:32000,maxOutputTokens:2048,model:async()=>{
      if(mode==="permission")principal=undefined;
      if(mode==="enabled")enabled=false;
      if(mode==="revision")await repo.change(id,undefined,p=>({plant:configurePlant(p,1,config,now)}));
      return result;
    }});
    await assert.rejects(service.suggest(actor,id,{kind:"water",revision:1}),PlantSuggestionError);
  }
});
