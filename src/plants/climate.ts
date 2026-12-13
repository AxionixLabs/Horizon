import { climateView,SHENZHEN_REFERENCE,WEATHER_REFRESH_MS,type ClimateSample,type ClimateView,type ForestWeather } from "./climate-contract.js";

export interface PlantClimateConfig { apiKey:string }
export function loadPlantClimateConfig(env:NodeJS.ProcessEnv=process.env):PlantClimateConfig|undefined{
  const apiKey=env.PLANTS_OPENWEATHER_API_KEY?.trim();
  if(!apiKey)return undefined;
  if(!/^[a-zA-Z0-9_-]{8,128}$/.test(apiKey))throw new Error("PLANTS_OPENWEATHER_API_KEY 格式无效");
  return {apiKey};
}
export function mapWeatherCode(code:number):ForestWeather{
  if((code>=200&&code<300)||(code>=300&&code<400)||(code>=500&&code<600))return "rain";
  if(code===701||code===741)return "fog";
  if(code===800)return "clear";
  if(code>=801&&code<=803)return "cloudy";
  if(code===804)return "overcast";
  // 雪、烟尘、强风等未实现类型不伪装成晴雨。
  return "unknown";
}
function object(value:unknown):Record<string,unknown>|undefined{return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:undefined;}
export function parseOpenWeather(value:unknown,now:number):ClimateSample{
  const row=object(value),coord=object(row?.coord),clouds=object(row?.clouds);
  const dt=row?.dt,conditions=row?.weather;
  if(!row||String(row.cod)!=="200"||!coord||typeof coord.lat!=="number"||typeof coord.lon!=="number"||
    !Number.isFinite(coord.lat)||!Number.isFinite(coord.lon)||Math.abs(coord.lat-SHENZHEN_REFERENCE.latitude)>.3||Math.abs(coord.lon-SHENZHEN_REFERENCE.longitude)>.3||
    typeof dt!=="number"||!Number.isSafeInteger(dt)||dt<=0||!Array.isArray(conditions)||!conditions.length||conditions.length>16)throw new Error("气象数据格式无效");
  const codes=conditions.map(condition=>object(condition)?.id);
  if(codes.some(code=>typeof code!=="number"||!Number.isInteger(code)||code<0||code>999))throw new Error("气象条件无效");
  const mapped=codes.map(code=>mapWeatherCode(code as number));
  const weather=mapped.includes("rain")?"rain":mapped.includes("fog")?"fog":mapped[0]!;
  const cloud=clouds?.all;
  if(cloud!==undefined&&(typeof cloud!=="number"||!Number.isFinite(cloud)||cloud<0||cloud>100))throw new Error("云量无效");
  const sample:ClimateSample={weather,cloud:typeof cloud==="number"?cloud/100:null,dataAt:dt*1000,source:"OpenWeather"};
  if(climateView(sample,now).status==="unavailable")throw new Error("气象时间无效或已过期");
  return sample;
}
async function readLimited(response:Response):Promise<unknown>{
  const reader=response.body?.getReader();if(!reader)throw new Error("气象响应为空");
  const decoder=new TextDecoder();let text="",bytes=0;
  try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>65536)throw new Error("气象响应过大");text+=decoder.decode(part.value,{stream:true});}return JSON.parse(text+decoder.decode());}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
export function openWeatherSource(config:PlantClimateConfig,fetcher:typeof fetch=fetch){
  return async(now:number):Promise<ClimateSample>=>{
    const url=new URL("https://api.openweathermap.org/data/2.5/weather");
    url.searchParams.set("lat",String(SHENZHEN_REFERENCE.latitude));url.searchParams.set("lon",String(SHENZHEN_REFERENCE.longitude));url.searchParams.set("appid",config.apiKey);
    const response=await fetcher(url,{headers:{accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(5000)});
    if(!response.ok){await response.body?.cancel().catch(()=>undefined);throw new Error("气象来源暂不可用");}
    return parseOpenWeather(await readLimited(response),now);
  };
}
/** 单 API 进程共享缓存；按需刷新、合并并发、不为每个浏览器建立上游任务。 */
export class PlantClimateCache{
  private last:ClimateSample|null=null;
  private nextAttempt=0;
  private failed=false;
  private pending:Promise<void>|undefined;
  constructor(private readonly source?: (now:number)=>Promise<ClimateSample>,private readonly clock=()=>Date.now()){}
  async read():Promise<ClimateView>{
    if(!this.source)return climateView(null,this.clock(),false);
    if(!this.pending&&this.clock()>=this.nextAttempt){
      const source=this.source;
      this.pending=Promise.resolve().then(async()=>{
        try{
          const sample=await source(this.clock());
          const state=climateView(sample,this.clock());
          if(state.status==="unavailable"||sample.dataAt<(this.last?.dataAt??0))throw new Error("气象数据过期");
          this.last=sample;this.failed=false;
          this.nextAttempt=this.clock()+(state.status==="fresh"?WEATHER_REFRESH_MS:120_000);
        }catch{this.failed=true;this.nextAttempt=this.clock()+120_000;}
      }).finally(()=>{this.pending=undefined;});
    }
    if(this.pending){
      // 已有未过期数据时立即返回；首次加载或完全过期才等待。
      if(climateView(this.last,this.clock()).sample===null)await this.pending;
    }
    const view=climateView(this.last,this.clock());
    return this.failed&&view.sample?{status:"stale",sample:view.sample}:view;
  }
}
