import assert from "node:assert/strict";
import test from "node:test";
import { canopyAtmosphere,canopyPlantLight } from "../../frontend/features/plants/forest/canopy-atmosphere.js";
import { CANOPY_SITES } from "../../frontend/features/plants/forest/illustration-layout.js";
import { previewEnvironment } from "../../frontend/features/plants/forest/preview-model.js";
import type { ForestSeason,ForestWeather } from "../../frontend/features/plants/forest/environment.js";

test("共用光场保持昼夜与雨雾差异，植物局部受光不改变投影",()=>{
  const day=previewEnvironment("summer","12:30","clear"),night=previewEnvironment("summer","22:00","clear"),fog=previewEnvironment("summer","12:30","fog");
  assert.ok(canopyAtmosphere(day).backgroundExposure>canopyAtmosphere(night).backgroundExposure);
  assert.ok(canopyAtmosphere(fog).airOpacity>canopyAtmosphere(day).airOpacity);
  assert.ok(canopyAtmosphere(fog).saturation<canopyAtmosphere(day).saturation);
  for(const {x,y} of CANOPY_SITES){
    assert.ok(canopyPlantLight(day,x,y).brightness>canopyPlantLight(night,x,y).brightness);
  }
  assert.throws(()=>canopyPlantLight(day,NaN,0),RangeError);
  assert.throws(()=>canopyPlantLight(day,1201,0),RangeError);
});
test("四季六天气逐分钟：光场和六处植株受光有界且连续",()=>{
  const seasons:ForestSeason[]=["spring","summer","autumn","winter"],weathers:ForestWeather[]=["clear","cloudy","overcast","rain","fog","unknown"];
  for(const season of seasons)for(const weather of weathers){
    const previous=new Map<string,ReturnType<typeof canopyPlantLight>>();
    for(let i=0;i<1440;i++){
      const hour=String(Math.floor(i/60)).padStart(2,"0")+":"+String(i%60).padStart(2,"0");
      const e=previewEnvironment(season,hour,weather),m=canopyAtmosphere(e);
      assert.ok(m.backgroundExposure>=.70&&m.backgroundExposure<=1.02);
      assert.ok(m.tone.white<=.98&&m.tone.black>0);
      assert.ok(m.saturation>=.75&&m.saturation<=1.01);
      assert.ok(m.hue>=-6.6&&m.hue<=0);
      for(const {id,x,y} of CANOPY_SITES){
        const v=canopyPlantLight(e,x,y),p=previous.get(id);
        assert.ok(v.brightness>=.60&&v.brightness<=1.12);
        assert.ok(v.saturation>=.64&&v.saturation<=1.04);
        assert.ok(v.hue>=-8.6&&v.hue<=0);
        if(p)for(const k of ["brightness","saturation","hue"] as const)assert.ok(Math.abs(v[k]-p[k])<.08,k);
        previous.set(id,v);
      }
    }
  }
});

test("蕨类图集的绒面调色仅改变材质，不改变通用受光规则",()=>{
  for(const weather of ["clear","overcast","rain","fog"] as const){
    const e=previewEnvironment("summer","12:30",weather);
    const common=canopyPlantLight(e,215,455),fern=canopyPlantLight(e,215,455,"fern");
    assert.ok(fern.saturation<=common.saturation);
    assert.ok(fern.brightness>=.60&&fern.brightness<=1.12);
    assert.equal(fern.hue,common.hue);
    assert.deepEqual(canopyPlantLight(e,215,455,"broadleaf"),common);
  }
});
