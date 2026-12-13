import type { AiConfig } from "../ai/config.js";
import type { AiSettingsService } from "../ai-settings/service.js";
import type { AiCapabilityDefinition } from "../ai-settings/types.js";
import type { AiTextResult } from "../ai/types.js";
import type { ApiPrincipal,ApiResponse } from "../core/http-routes.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { PlantError } from "./model.js";
import type { PlantRepository } from "./repository.js";
import { PLANT_SUGGESTION,PlantSuggestionError,PlantSuggestionService } from "./suggestion.js";

export const plantSuggestionCapability=(available:()=>boolean):AiCapabilityDefinition=>({
  id:PLANT_SUGGESTION,name:"植物养护周期建议",category:"植物养护",description:"根据已配置的植物事实建议复查周期；成员确认后才保存。",available,
});
export function createPlantSuggestionModule(repository:PlantRepository,settings:AiSettingsService,resolvePrincipal:(id:string)=>Promise<ApiPrincipal|undefined>,ai?:AiConfig):RelayModule {
  return {name:"plants-ai",register({http,capabilities}){
    const service=new PlantSuggestionService(repository,{
      enabled:async()=>Boolean(ai?.enabled&&ai.apiKey&&await settings.isEnabled(PLANT_SUGGESTION)),
      resolvePrincipal,maxInputChars:ai?.maxInputChars??0,maxOutputTokens:ai?.maxOutputTokens??16,
      model:async(request,signal)=>await capabilities.invoke("ai.text.generate",request,{signal}) as AiTextResult,
    });
    const access={access:"authenticated" as const,requiredPermissions:["plants:read","plants:care"]};
    const handle=(action:()=>Promise<unknown>):Promise<ApiResponse>=>action().then(body=>({status:200,body,headers:{"cache-control":"no-store"}})).catch(error=>({
      status:error instanceof PlantSuggestionError||error instanceof PlantError?error.status:503,
      body:{error:error instanceof PlantSuggestionError||error instanceof PlantError?error.message:"AI 建议暂时不可用，请稍后重试"},
      headers:{"cache-control":"no-store"},
    }));
    const disposers=[
      http.register({...access,id:"plants.ai.status",method:"GET",match:exactPath("/api/v1/plants/ai/status"),handle:request=>handle(()=>service.status(request.principal))}),
      http.register({...access,id:"plants.ai.suggest",method:"POST",match:path=>{
        const match=/^\/api\/v1\/plants\/([a-f0-9-]{36})\/suggestion$/i.exec(path);
        return match?{id:match[1]!}:undefined;
      },handle:(request,params)=>handle(async()=>{
        if(request.principal?.kind!=="user"||request.headers["x-platform-actor-id"]!==request.principal.id)throw new PlantSuggestionError(409,"登录账号已变化，请刷新");
        return service.suggest(request.principal,params.id!,request.body,request.signal);
      })}),
    ];
    return()=>{disposers.reverse().forEach(dispose=>dispose());};
  }};
}
