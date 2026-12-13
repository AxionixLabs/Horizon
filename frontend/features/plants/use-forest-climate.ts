import { useEffect,useState } from "react";
import { climateView,FOREST_WEATHERS,WEATHER_REFRESH_MS,type ClimateView,type ClimateSample } from "../../../src/plants/climate-contract.js";
import { requestJson } from "../../shared/api.js";

const unavailable:ClimateView={status:"unavailable",sample:null};
function validate(value:ClimateView):ClimateView{
  if(value?.status==="unconfigured")return {status:"unconfigured",sample:null};
  if(value?.status==="unavailable")return unavailable;
  const sample=value?.sample;
  if((value?.status!=="fresh"&&value?.status!=="stale")||!sample||sample.source!=="OpenWeather"||!FOREST_WEATHERS.includes(sample.weather)||
    !Number.isSafeInteger(sample.dataAt)||!(sample.cloud===null||(Number.isFinite(sample.cloud)&&sample.cloud>=0&&sample.cloud<=1)))return unavailable;
  const current=climateView(sample,Date.now());
  return value.status==="stale"&&current.sample?{status:"stale",sample:current.sample}:current;
}
export function useForestClimate(actor:string|undefined,minute:number){
  const [state,setState]=useState<{actor:string;view:ClimateView}|null>(null);
  useEffect(()=>{
    if(!actor)return;
    let timer:ReturnType<typeof setTimeout>|undefined,controller:AbortController|undefined,disposed=false;
    const refresh=()=>{
      clearTimeout(timer);
      if(document.hidden||disposed||controller)return;
      const current=new AbortController();controller=current;
      void requestJson<ClimateView>("/api/v1/plants/climate",{signal:current.signal,cache:"no-store"},8000).then(value=>{
        if(!current.signal.aborted&&!disposed)setState({actor,view:validate(value)});
      }).catch(()=>{
        if(!current.signal.aborted&&!disposed)setState(previous=>{
          const sample:ClimateSample|null=previous?.actor===actor?previous.view.sample:null;
          const view=climateView(sample,Date.now());
          return {actor,view:view.sample?{status:"stale",sample:view.sample}:unavailable};
        });
      }).finally(()=>{
        if(controller===current){controller=undefined;if(!disposed&&!document.hidden)timer=setTimeout(refresh,WEATHER_REFRESH_MS);}
      });
    };
    const visibility=()=>{if(document.hidden){clearTimeout(timer);controller?.abort();controller=undefined;}else refresh();};
    document.addEventListener("visibilitychange",visibility);refresh();
    return()=>{disposed=true;clearTimeout(timer);controller?.abort();document.removeEventListener("visibilitychange",visibility);};
  },[actor]);
  if(!actor||state?.actor!==actor)return unavailable;
  if(state.view.status==="unconfigured")return state.view;
  const current=climateView(state.view.sample,Math.max(Date.now(),minute*60000));
  return state.view.status==="stale"&&current.sample?{status:"stale" as const,sample:current.sample}:current;
}
