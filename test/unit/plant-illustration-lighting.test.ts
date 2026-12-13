import assert from "node:assert/strict";
import test from "node:test";
import { illustrationLighting } from "../../frontend/features/plants/forest/illustration-lighting.js";
import { previewEnvironment } from "../../frontend/features/plants/forest/preview-model.js";
import type { ForestSeason,ForestWeather } from "../../frontend/features/plants/forest/environment.js";

test("同构图光场昼夜、云量、雨雾与粒子独立",()=>{
  const light=(hour:string,weather:ForestWeather)=>illustrationLighting(previewEnvironment("summer",hour,weather));
  const day=light("12:30","clear"),night=light("22:00","clear"),rain=light("12:30","rain"),fog=light("12:30","fog");
  assert.ok(day.exposure>night.exposure);
  assert.ok(night.canopyShade>day.canopyShade);
  assert.ok(rain.warmLight<day.warmLight);
  assert.ok(fog.airOpacity>day.airOpacity);
  assert.ok(rain.wetOpacity>day.wetOpacity);
  assert.equal(day.firefly,0);assert.ok(night.firefly>0);
  assert.equal(day.rain,0);assert.ok(rain.rain>0);
});
test("四季六天气全日光场有限、范围稳定且相邻分钟连续",()=>{
  const seasons:ForestSeason[]=["spring","summer","autumn","winter"];
  const weathers:ForestWeather[]=["clear","cloudy","overcast","rain","fog","unknown"];
  for(const season of seasons)for(const weather of weathers){
    let previous:ReturnType<typeof illustrationLighting>|undefined;
    for(let minute=0;minute<1440;minute++){
      const hour=String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
      const m=illustrationLighting(previewEnvironment(season,hour,weather));
      for(const [key,value] of Object.entries(m)){
        assert.ok(Number.isFinite(value),key);
        if(key==="groundHue")assert.ok(value>=-12&&value<=0);
        else if(key==="exposure")assert.ok(value>=.56&&value<=1.06);
        else assert.ok(value>=0&&value<=1,key);
        if(previous)assert.ok(Math.abs(value-previous[key as keyof typeof m])<.04,key);
      }
      previous=m;
    }
  }
});
