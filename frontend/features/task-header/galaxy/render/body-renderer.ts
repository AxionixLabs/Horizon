import { logoPlanetSprite, planetSprite, TEXTURE_LIGHT_ANGLE } from "./planet-sprite.js";
import { stellarDirection } from "../math/celestial-light.js";
import { paintPlanetRings,paintRingSpokes,updateRingShadows,ringReflectance } from "./planet-rings.js";
import { satelliteGeometry } from "../math/satellites.js";
import { paintRingGlints } from "./ring-glints.js";
import type { Textures } from "./assets.js";
import type { PlanetView,SystemView } from "./system-view.js";

export function paintBody(view:SystemView,node:PlanetView,textures:Textures,time:number,reducedMotion:boolean) {
  const c=view.canvas.context,p=node.planet,b=node.body,r=b.radius,x=b.x,y=b.y;
  const light=stellarDirection(view.project,p.angle+time*p.speed,node.light),angle=Math.atan2(light.y,light.x);
  const rings=p.ring?view.ringImages.get(p.ring.key):undefined;
  const event=view.frame.events.find(event=>event.kind==="spokes"&&event.bodyId===p.id);
  const glint=view.frame.events.find(event=>event.kind==="glint"&&event.bodyId===p.id);
  const moon=p.material?satelliteGeometry(view.project,light,time,p.material==="mineral"):undefined;
  const drawMoon=()=>{if(!moon)return;c.save();c.globalAlpha=1-moon.darkness*.85;c.fillStyle=p.material==="mineral"?"#ad9982":"#b7c5c2";c.beginPath();c.arc(x+moon.moon.x*r,y+moon.moon.y*r,Math.max(.65,r*.14),0,Math.PI*2);c.fill();c.restore();};
  if(moon&&moon.moon.z<0)drawMoon();
  const drawRing=(front:boolean)=>{
    if(!rings||!p.ring)return;
    const incidence=Math.abs(node.ringPose.normal.x*light.x+node.ringPose.normal.y*light.y+node.ringPose.normal.z*light.z);
    c.save();c.globalAlpha=ringReflectance(p.ring.style,incidence,node.ringPose.normal.z);
    paintPlanetRings(c,front?rings.shadedFront:rings.shadedBack,x,y,r,node.ringPose);c.restore();
    if(event&&!reducedMotion&&view.effects.claim(3)===3)paintRingSpokes(c,p.ring,x,y,r,node.ringPose,event.age,event.duration,event.seed,front);
    if(glint&&!reducedMotion)paintRingGlints(c,p.ring,x,y,r,node.ringPose,light,glint,front,view.effects.claim(view.frame.quality === "economy" ? 1 : 3));
  };
  if(rings&&p.ring){updateRingShadows(rings,p.ring,node.ringPose,light);drawRing(false);}
  const logo=p.logoUrl?textures.logos.get(p.logoUrl):undefined;
  if(!logo?.ready){
    const sprite=planetSprite(node.sprite,p,textures,time,light.z),size=r/28*32;
    c.save();c.translate(x,y);c.rotate(angle-TEXTURE_LIGHT_ANGLE);c.drawImage(sprite,-size,-size,size*2,size*2);c.restore();
    if(rings)c.drawImage(rings.surface.image,x-r,y-r,r*2,r*2);
    const rim=p.material==="barren"?0:p.appearance?.rim??(p.material==="verdant"?.65:.22),color=p.appearance?.atmosphere??(p.material==="verdant"?[118,198,190]:[204,190,154]);
    c.save();c.translate(x,y);c.rotate(angle);c.strokeStyle=`rgba(${color.join(",")},${rim*(.48+.3*Math.sqrt(Math.max(0,1-light.z*light.z)))})`;
    c.lineWidth=p.material==="verdant"?Math.max(.65,r*.08):Math.max(.5,r*.035);c.beginPath();c.arc(0,0,r*.98,-1.25,1.25);c.stroke();
    if(p.appearance?.material==="metal"||p.appearance?.material==="copper"){
      c.strokeStyle=`rgba(244,248,230,${.3+Math.max(0,light.z)*.3})`;c.lineWidth=Math.max(.5,r*.04);c.beginPath();c.arc(0,0,r*.88,-.22,.22);c.stroke();
    }
    if(p.material==="mineral"){
      c.fillStyle=`rgba(232,222,188,${.2+Math.max(0,light.z)*.35})`;
      for(let i=0;i<3;i++){const a=(i-1)*.27,rr=r*(.72+i*.06);c.fillRect(Math.cos(a)*rr,Math.sin(a)*rr,Math.max(.5,r*.055),Math.max(.4,r*.025));}
    }
    c.restore();
    if(moon?.shadow){c.save();c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.clip();c.fillStyle="#071018ba";c.beginPath();c.ellipse(x+moon.shadow.x*r,y+moon.shadow.y*r,r*.16,r*.12,angle,0,Math.PI*2);c.fill();c.restore();}
  } else c.drawImage(logoPlanetSprite(node.sprite,p,logo.image),x-r,y-r,r*2,r*2);
  drawRing(true);
  if(moon&&moon.moon.z>=0)drawMoon();
}
