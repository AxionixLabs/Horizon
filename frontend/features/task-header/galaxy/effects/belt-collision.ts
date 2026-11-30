import { beltOrbit } from "./asteroid-belt.js";
import { orbitalSpeed } from "../math/orbital-physics.js";
import { SYSTEM_STYLES } from "../model/config.js";
import { smoothstep } from "../math/celestial-light.js";
import type { GalaxyEffectDefinition } from "./types.js";

export const beltCollision:GalaxyEffectDefinition={
  id:"belt-local-collision",layer:"foreground",appliesTo:id=>id==="web"||id==="productivity",
  create(id){
    const point={x:0,y:0,depth:0,perspective:1};
    return {render(frame){
      const event=frame.events?.find(event=>event.kind==="collision");if(!event||frame.reducedMotion)return;
      const belt=beltOrbit(frame.orbits);if(!belt.center)return;
      const mass=id==="web"?SYSTEM_STYLES.web.stellarMass:SYSTEM_STYLES.productivity.stellarMass;
      const center=event.angle+frame.time*orbitalSpeed(belt.center,mass),age=event.age-.8;
      const count=frame.takeBudget(frame.quality==="economy"?4:8),c=frame.context;
      c.fillStyle=id==="web"?"#c1a084":"#a3b59c";
      for(let i=0;i<count;i++){
        if(age<0&&i>1)break;
        const seedAngle=event.seed*.001+i*2.39996;
        const radius=belt.center+(age<0?0:Math.sin(seedAngle)*belt.spread*Math.min(1,age*.5));
        const angle=center+(age<0?(i?1:-1)*(-age)*.045:Math.cos(seedAngle)*Math.min(.065,age*.022));
        frame.projectOrbit(angle,radius,point);
        c.globalAlpha=(point.depth<0?.36:.75)*(1-smoothstep(event.duration*.4,event.duration,event.age));
        const size=(age<0?1.7:1.1+i%3*.25)*Math.min(1.3,frame.scale)*point.perspective;
        const x=frame.star.x+point.x*frame.scale,y=frame.star.y+point.y*frame.scale;
        if(frame.bodies.some(body=>body.depth>point.depth&&Math.hypot(body.x-x,body.y-y)<body.radius))continue;
        c.fillRect(x-size/2,y-size/2,size,size*.7);
      }
    }};
  }
};
