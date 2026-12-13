import type { RelayModule } from "../core/module.js";
import { exactPath } from "../core/http-routes.js";
import { hasPermission } from "../security/types.js";
import { openWeatherSource,PlantClimateCache,type PlantClimateConfig } from "./climate.js";
export function createPlantClimateModule(config?:PlantClimateConfig):RelayModule{
  const cache=new PlantClimateCache(config?openWeatherSource(config):undefined);
  return {name:"plants-climate",register({http}){
    return http.register({id:"plants.climate",method:"GET",access:"authenticated",requiredPermissions:["plants:read"],match:exactPath("/api/v1/plants/climate"),
      async handle(request){
        const headers={"cache-control":"no-store"};
        if(request.principal?.kind!=="user"||!hasPermission(request.principal,"plants:read"))return {status:403,body:{error:"当前账号没有植物读取权限"},headers};
        return {status:200,body:await cache.read(),headers};
      }});
  }};
}
