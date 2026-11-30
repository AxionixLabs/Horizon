import { makeLayer } from "../render/canvas.js";
import { smoothstep } from "../math/celestial-light.js";
import { cloudEvolution, oceanGlint } from "./surface-weather.js";
import { variation } from "./variation.js";
import type { EffectBody,EffectFrame,GalaxyEffectDefinition } from "./types.js";

export function nightCloud(body:EffectBody,seed:number) {
  const lx=body.lightX??-1,ly=body.lightY??0,lz=body.lightZ??0,angle=Math.atan2(ly,lx)+Math.PI+(seed%17-8)*.035;
  const radius=.70+.14*Math.max(0,lz),x=Math.cos(angle)*radius,y=Math.sin(angle)*radius,z=Math.sqrt(1-radius*radius);
  return {x,y,visible:x*lx+y*ly+z*lz<.10};
}
function clipForeground(frame:EffectFrame,body:EffectBody) {
  const c=frame.context;c.beginPath();c.rect(0,0,frame.width,frame.height);
  for(const other of frame.bodies)if(other.id!==body.id&&other.depth>body.depth){c.moveTo(other.x+other.radius,other.y);c.arc(other.x,other.y,other.radius,0,Math.PI*2);}
  if(body.depth<0){c.moveTo(frame.star.x+frame.star.radius,frame.star.y);c.arc(frame.star.x,frame.star.y,frame.star.radius,0,Math.PI*2);}
  c.clip("evenodd");
}
export const planetWeather:GalaxyEffectDefinition={
  id:"local-atmospheric-weather",layer:"foreground",
  create(){
    const cloud=makeLayer(64,64,1),c=cloud.context;
    const glow=c.createRadialGradient(32,32,0,32,32,30);glow.addColorStop(0,"#eefdf4e0");glow.addColorStop(.23,"#aed8e7a0");glow.addColorStop(1,"#a5c9db00");
    c.fillStyle=glow;c.fillRect(0,0,64,64);
    const pixels=c.getImageData(0,0,64,64);
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){
      const i=(y*64+x)*4,texture=.58+.20*Math.sin(x*.37+Math.sin(y*.26)*2)+.15*Math.sin(y*.52-x*.13);
      pixels.data[i+3]=Math.round(pixels.data[i+3]!*texture);
    }
    c.putImageData(pixels,0,0);
    const shine = makeLayer(48,48,1), highlight = shine.context.createRadialGradient(24,24,0,24,24,23);
    highlight.addColorStop(0,"#edf8edcb");highlight.addColorStop(.16,"#d2e6e077");highlight.addColorStop(.5,"#aacfd62b");highlight.addColorStop(1,"#aacfd600");
    shine.context.fillStyle=highlight;shine.context.fillRect(0,0,48,48);
    const paintClouds = (frame: EffectFrame, body: EffectBody, seed: number, age: number, duration: number, ambient = false) => {
      const evolution = cloudEvolution(age, duration, seed), c = frame.context;
      const count = frame.takeBudget(frame.quality === "economy" ? 2 : 4);
      c.save(); clipForeground(frame, body); c.beginPath(); c.arc(body.x, body.y, body.radius * .98, 0, Math.PI * 2); c.clip();
      for (let i = 0; i < count; i++) {
        const angle = variation(seed, i + 10) * Math.PI * 2 + evolution.rotation;
        const r = (.3 + variation(seed, i + 20) * .43) * evolution.spread;
        const x = Math.cos(angle) * r, y = Math.sin(angle) * r, z = Math.sqrt(1 - r * r);
        const daylight = Math.max(.12, x * (body.lightX ?? -1) + y * (body.lightY ?? 0) + z * (body.lightZ ?? 0));
        c.globalAlpha = (ambient ? .075 : evolution.density * .25) * daylight;
        c.save(); c.translate(body.x + x * body.radius, body.y + y * body.radius); c.rotate(angle + .5);
        const size = body.radius * (ambient ? .8 : .95);
        c.drawImage(cloud.image, -size / 2, -size / 4, size, size / 2); c.restore();
      }
      if (!ambient && evolution.flash && frame.takeBudget(1)) {
        const spot = nightCloud(body, seed);
        if (spot.visible) { c.globalAlpha = evolution.flash * evolution.density * .55; const r = body.radius * .6; c.drawImage(cloud.image, body.x + spot.x * body.radius - r / 2, body.y + spot.y * body.radius - r / 2, r, r); }
      }
      c.restore();
    };
    return {render(frame){
      if(frame.reducedMotion)return;
      for (const body of frame.bodies) {
        if (body.hasLogo || !(body.ocean || body.material === "verdant")) continue;
        const glint = oceanGlint(body, frame.time);
        if (glint.opacity > .01 && frame.takeBudget(1)) {
          const c = frame.context, size = body.radius * .65;
          c.save(); clipForeground(frame, body); c.beginPath(); c.arc(body.x, body.y, body.radius * .98, 0, Math.PI * 2); c.clip();
          c.globalAlpha = glint.opacity;
          c.drawImage(shine.image, body.x + glint.x * body.radius - size / 2, body.y + glint.y * body.radius - size / 2, size, size); c.restore();
        }
        const gathering = frame.events?.find(event => event.kind === "clouds" && event.bodyId === body.id);
        if (gathering) paintClouds(frame, body, gathering.seed, gathering.age, gathering.duration);
        else paintClouds(frame, body, Math.round(body.orbitAngle * 1000), frame.time, 1, true);
      }
      const event=frame.events?.find(event=>event.kind==="meteor"||event.kind==="lightning"),body=event&&frame.bodies.find(body=>body.id===event.bodyId&&body.material==="verdant");
      if(!event||!body)return;
      const c=frame.context;c.save();clipForeground(frame,body);
      if(event.kind==="lightning"){
        const spot=nightCloud(body,event.seed),age=event.age-.8;
        if(spot.visible&&age>0&&age<1.15&&frame.takeBudget(1)){
          c.beginPath();c.arc(body.x,body.y,body.radius*.98,0,Math.PI*2);c.clip();
          c.globalAlpha=Math.sin(age/1.15*Math.PI)**2*.8;
          const size=body.radius*.85;c.drawImage(cloud.image,body.x+spot.x*body.radius-size/2,body.y+spot.y*body.radius-size/2,size,size);
        }
      }else{
        c.beginPath();c.arc(body.x,body.y,body.radius*1.34,0,Math.PI*2);c.arc(body.x,body.y,body.radius*1.01,0,Math.PI*2,true);c.clip();
        const count=frame.takeBudget(frame.quality==="economy"?1:2);
        for(let i=0;i<count;i++){
          const t=(event.age-i*1.35-.3)/1.45;if(t<0||t>1)continue;
          const angle=event.angle+(t-.5)*.95,tail=angle-.19, radius=body.radius*(1.28-t*.18);
          c.strokeStyle="#d9ecd7";c.globalAlpha=smoothstep(0,.17,t)*(1-smoothstep(.5,1,t))*.85;c.lineWidth=Math.max(.65,body.radius*.055);c.lineCap="round";
          c.beginPath();c.arc(body.x,body.y,radius,tail,angle);c.stroke();
        }
      }
      c.restore();
    },dispose(){for(const image of [cloud.image,shine.image]){image.width=1;image.height=1;}}};
  }
};
