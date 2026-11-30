import { makeLayer } from "./canvas.js";
import type { RingProfile } from "../model/types.js";
import type { ringOrientation } from "../math/ring-orientation.js";
import type { Vector3 } from "../math/celestial-light.js";
import { fillRingShadowMasks } from "../math/ring-shadow-mask.js";

export const RING_LIMITS = { ice: [1.35,1.75], dust: [1.23,2.3], rubble: [1.50,2.23], double: [1.20,2.14], silk: [1.48,2.08] } as const;
/** Five material families; half-disks retain proper foreground/background occlusion. */
export function createPlanetRings(profile: RingProfile, resolution = 160) {
  const layers = [false,true].map(front => {
    const { image,context:c } = makeLayer(160,160,resolution/160); c.translate(80,80);
    const [inner,outer] = RING_LIMITS[profile.style], color = profile.color;
    const radiusScale = 80/2.45, start = front ? 0 : Math.PI;
    let value = profile.seed;
    const random = () => { value = Math.imul(1664525,value)+1013904223|0; return (value>>>0)/4294967296; };
    const rgb = color.join(",");
    if (profile.style === "rubble") {
      for (let i=0;i<460;i++) {
        const angle = start+random()*Math.PI, radius = (inner+(outer-inner)*random())*radiusScale;
        const gap = Math.sin(angle*4+profile.seed)*.5+.5;
        if (gap < .14) continue;
        const size = .35+random()*.8;
        c.fillStyle = `rgba(${rgb},${(front?.62:.36)*(.3+random()*.7)})`;
        c.fillRect(Math.cos(angle)*radius,Math.sin(angle)*radius,size,size);
      }
    } else {
      const count = profile.style === "silk" ? 8 : profile.style === "ice" ? 20 : 46;
      for (let i=0;i<count;i++) {
        const t = i/(count-1), radius = inner+(outer-inner)*t;
        if (profile.style === "dust" && t>.46 && t<.56 || profile.style === "double" && t>.28 && t<.77) continue;
        const grain = .48+random()*.52;
        const bright = profile.style === "ice" ? .8 : profile.style === "silk" ? .62 : .7;
        c.strokeStyle = `rgba(${rgb},${(front?bright:bright*.58)*grain})`;
        c.lineWidth = profile.style === "silk" ? .48 : profile.style === "ice" ? .5 : .7;
        c.beginPath(); c.arc(0,0,radius*radiusScale,start,start+Math.PI); c.stroke();
      }
      if (profile.style === "ice") {
        c.strokeStyle = `rgba(233,249,255,${front?.8:.4})`; c.lineWidth = .8;
        c.beginPath(); c.arc(0,0,outer*radiusScale,start,start+Math.PI);c.stroke();
      }
    }
    return image;
  });
  const mask = makeLayer(64,64,1), surface = makeLayer(64,64,1);
  return { back: layers[0]!,front:layers[1]!, shadedBack: makeLayer(resolution,resolution,1).image,
    shadedFront: makeLayer(resolution,resolution,1).image, mask, surface, ringPixels: mask.context.createImageData(64,64),
    surfacePixels: surface.context.createImageData(64,64), lightKey: "", resolution };
}
export type RingImages = ReturnType<typeof createPlanetRings>;
export function ringReflectance(style:RingProfile["style"],incidence:number,viewAngle:number) {
  const lit=Math.max(0,Math.min(1,incidence)),facing=Math.abs(viewAngle);
  if(style==="ice")return .52+.48*Math.pow(lit,.42);
  if(style==="dust")return .58+.3*Math.sqrt(lit)+.12*(1-facing);
  if(style==="rubble")return .48+.46*lit;
  return .56+.44*Math.sqrt(lit);
}
export function disposePlanetRings(images: RingImages) { for (const image of [images.back,images.front,images.shadedBack,images.shadedFront,images.mask.image,images.surface.image]) { image.width=1; image.height=1; } }
export function paintPlanetRings(c: CanvasRenderingContext2D,image: HTMLCanvasElement,x:number,y:number,radius:number,pose:ReturnType<typeof ringOrientation>) {
  c.save(); c.translate(x,y); c.rotate(pose.tilt); c.scale(1,pose.flatten);
  c.drawImage(image,-radius*2.45,-radius*2.45,radius*4.9,radius*4.9); c.restore();
}

/** Two small ray masks, refreshed only when the quantized lighting/orientation changes. */
export function updateRingShadows(images: RingImages, profile: RingProfile, pose: ReturnType<typeof ringOrientation>, light: Vector3) {
  const key = [light.x,light.y,light.z,pose.normal.x,pose.normal.y,pose.normal.z,pose.u.x,pose.u.y,pose.u.z].map(v => Math.round(v*24)).join(",");
  if (images.lightKey === key) return;
  images.lightKey = key;
  const [inner,outer] = RING_LIMITS[profile.style];
  fillRingShadowMasks(images.ringPixels.data,images.surfacePixels.data,pose,light,inner,outer,profile.style);
  images.mask.context.putImageData(images.ringPixels,0,0);images.surface.context.putImageData(images.surfacePixels,0,0);
  for(const [source,target] of [[images.back,images.shadedBack],[images.front,images.shadedFront]] as const) {
    const c=target.getContext("2d")!;c.clearRect(0,0,target.width,target.height);c.drawImage(source,0,0);
    c.globalCompositeOperation="source-atop";c.drawImage(images.mask.image,0,0,target.width,target.height);c.globalCompositeOperation="source-over";
  }
}

export function paintRingSpokes(c: CanvasRenderingContext2D, profile: RingProfile, x:number,y:number,r:number,pose:ReturnType<typeof ringOrientation>,age:number,duration:number,seed:number,front:boolean) {
  const [inner,outer]=RING_LIMITS[profile.style], fade=Math.sin(Math.PI*Math.min(1,age/duration))**2;
  c.save();c.translate(x,y);c.rotate(pose.tilt);c.scale(1,pose.flatten);
  c.beginPath();c.arc(0,0,outer*r,front?0:Math.PI,front?Math.PI:Math.PI*2);c.arc(0,0,inner*r,front?Math.PI:Math.PI*2,front?0:Math.PI,true);c.closePath();c.clip();
  c.strokeStyle=`rgba(10,19,28,${fade*.55})`;c.lineWidth=Math.max(.9,r*.11);c.lineCap="round";
  for(let i=0;i<3;i++){const a=seed*.01+age*.15+i*.15;c.beginPath();c.moveTo(Math.cos(a)*inner*r,Math.sin(a)*inner*r);c.lineTo(Math.cos(a)*outer*r,Math.sin(a)*outer*r);c.stroke();}
  c.restore();
}
