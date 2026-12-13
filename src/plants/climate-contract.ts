/** 共享城市参考点；不收集成员地理位置。 */
export const SHENZHEN_REFERENCE={latitude:22.5431,longitude:114.0579,timezone:"Asia/Shanghai"} as const;
export const WEATHER_FRESH_MS=30*60_000;
export const WEATHER_MAX_AGE_MS=60*60_000;
export const WEATHER_REFRESH_MS=10*60_000;
export const FOREST_WEATHERS=["clear","cloudy","overcast","rain","fog","unknown"] as const;
export type ForestWeather=typeof FOREST_WEATHERS[number];
export interface ClimateSample { weather:ForestWeather; cloud:number|null; dataAt:number; source:"OpenWeather" }
export type ClimateView={status:"fresh"|"stale";sample:ClimateSample}|{status:"unconfigured"|"unavailable";sample:null};
/** 独立于请求缓存时间，依据数据本身的时间判断可用性。 */
export function climateView(sample:ClimateSample|null,now:number,configured=true):ClimateView{
  if(!configured)return {status:"unconfigured",sample:null};
  if(!sample||!Number.isFinite(sample.dataAt)||sample.dataAt>now+120_000||now-sample.dataAt>=WEATHER_MAX_AGE_MS)return {status:"unavailable",sample:null};
  return {status:now-sample.dataAt>=WEATHER_FRESH_MS?"stale":"fresh",sample};
}
