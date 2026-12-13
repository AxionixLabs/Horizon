import assert from "node:assert/strict";
import test from "node:test";
import { PlantClimateCache,parseOpenWeather,mapWeatherCode,openWeatherSource,loadPlantClimateConfig } from "../../src/plants/climate.js";
import { WEATHER_MAX_AGE_MS } from "../../src/plants/climate-contract.js";
import { forestEnvironment } from "../../frontend/features/plants/forest/environment.js";
const start=Date.parse("2026-12-14T00:00:00Z");
const body=(now:number,code=500)=>({cod:200,coord:{lat:22.54,lon:114.05},dt:Math.floor(now/1000),weather:[{id:code}],clouds:{all:92}});
test("天气映射、位置及时间校验，未支持现象不假装晴天",()=>{
  assert.deepEqual([800,802,804,500,741,600,721].map(mapWeatherCode),["clear","cloudy","overcast","rain","fog","unknown","unknown"]);
  const value=parseOpenWeather(body(start),start);assert.equal(value.cloud,.92);assert.equal(value.weather,"rain");
  assert.throws(()=>parseOpenWeather({...body(start),coord:{lat:35,lon:139}},start));
  assert.throws(()=>parseOpenWeather(body(start-3600000),start));
  assert.throws(()=>parseOpenWeather(body(start+180000),start));
  assert.throws(()=>parseOpenWeather({...body(start),clouds:{all:101}},start));
});
test("共享缓存合并并发、退避、旧数据到期及恢复",async()=>{
  let now=start,calls=0,fail=false;
  const cache=new PlantClimateCache(async t=>{calls++;if(fail)throw new Error("offline");return parseOpenWeather(body(t),t);},()=>now);
  const initial=await Promise.all(Array.from({length:20},()=>cache.read()));assert.equal(calls,1);assert.ok(initial.every(x=>x.status==="fresh"));
  fail=true;now+=31*60000;assert.equal((await cache.read()).status,"stale");
  await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);
  await cache.read();assert.equal(calls,2);
  now=start+WEATHER_MAX_AGE_MS;assert.equal((await cache.read()).status,"unavailable");
  fail=false;now+=120000;assert.equal((await cache.read()).status,"fresh");
  assert.equal((await new PlantClimateCache().read()).status,"unconfigured");
});
test("固定 HTTPS 来源、无配置默认关闭、光照云量与雨雾独立",async()=>{
  assert.equal(loadPlantClimateConfig({}),undefined);
  const fetcher:typeof fetch=async input=>{const url=new URL(String(input));assert.equal(url.origin,"https://api.openweathermap.org");assert.equal(url.searchParams.get("lat"),"22.5431");return new Response(JSON.stringify(body(start)));};
  assert.equal((await openWeatherSource({apiKey:"test_key"},fetcher)(start)).weather,"rain");
  const instant=new Date("2026-07-15T12:30:00+08:00");
  assert.ok(forestEnvironment({instant,weather:"cloudy",cloudCover:.2}).direct>forestEnvironment({instant,weather:"cloudy",cloudCover:.8}).direct);
  assert.ok(forestEnvironment({instant,weather:"rain",cloudCover:0}).rain>0);
});

test("刷新失败即标记缓存，即使原观测尚不足三十分钟",async()=>{
  let now=start,fail=false;
  const cache=new PlantClimateCache(async t=>{if(fail)throw new Error("offline");return parseOpenWeather(body(t),t);},()=>now);
  assert.equal((await cache.read()).status,"fresh");
  fail=true;now+=10*60000;await cache.read();await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await cache.read()).status,"stale");
  fail=false;now+=120000;await cache.read();await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await cache.read()).status,"fresh");
});
