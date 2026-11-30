import { sampleStorm, STORM_TRAVEL, smooth, windEnvelope, auroraEnvelope } from "./storm-timeline.js";
import { streamEnergy, stormProfile } from "./storm-profile.js";
import type { GalaxyEffectDefinition } from "./types.js";
import { makeLayer } from "../render/canvas.js";

/** Sustained outward plasma: a diffuse sheath and independently timed, ballistic filaments. */
export const solarStorm: GalaxyEffectDefinition = {
  id: "solar-wind-impact", layer: "background",
  create(id, seed) {
    const profile = stormProfile(id), point = { x: 0, y: 0, depth: 0, perspective: 1 };
    const streak = makeLayer(64, 16, 1), volume = makeLayer(96, 24, 1);
    for (const [layer, broad] of [[streak, false], [volume, true]] as const) {
      const width = layer.image.width, height = layer.image.height, pixels = layer.context.createImageData(width, height);
      for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        const across = (y/height-.5)*2, along = Math.sin(Math.PI*x/width);
        const density = Math.exp(-across*across*(broad ? 4 : 12)) * along**(broad ? .8 : 1.3);
        const color = broad ? profile.color : profile.hot, offset=(y*width+x)*4;
        pixels.data[offset]=color[0]; pixels.data[offset+1]=color[1]; pixels.data[offset+2]=color[2];
        pixels.data[offset+3]=density*(broad ? 75 : 230);
      }
      layer.context.putImageData(pixels,0,0);
    }
    return { render(frame) {
      const timeline = sampleStorm(frame), index = timeline.index;
      if (index < 0) return;
      const body = frame.bodies[index]!, { age, duration } = timeline, c = frame.context;
      const energy = streamEnergy(age*profile.tempo, timeline.seed+seed);
      const impact = frame.reducedMotion ? .4 : auroraEnvelope(age,duration)*(.42+energy*.58);
      if (impact > .005) {
        const strokes = frame.takeBudget(frame.quality === "economy" ? 1 : 2);
        c.save(); c.translate(body.x,body.y); c.rotate(Math.atan2(body.y-frame.star.y,body.x-frame.star.x));
        const r = body.radius, nose = (1.69-impact*.26)*r;
        c.lineCap = "round";
        for (let i=0;i<strokes;i++) {
          c.strokeStyle = `rgb(${profile.aurora[i ? 0 : 1].join(",")})`;
          c.globalAlpha = impact*(i ? .54 : .18); c.lineWidth = i ? Math.max(.65,frame.scale) : Math.max(2,r*.18);
          c.beginPath(); c.moveTo(r*2.1,-r*1.35);
          c.bezierCurveTo(-nose*.5,-r*1.7,-nose,-r*.8,-nose,0);
          c.bezierCurveTo(-nose,r*.8,-nose*.5,r*1.7,r*2.1,r*1.35); c.stroke();
        }
        c.restore();
      }
      if (frame.reducedMotion) return;
      const envelope = windEnvelope(age,duration);
      if (envelope < .005) return;
      const tx = body.x-frame.star.x, ty = body.y-frame.star.y, distance = Math.hypot(tx,ty);
      const start = frame.star.radius*1.04, end = distance-body.radius*1.45, length=end-start;
      if (length<=3) return;
      const ux=tx/distance, uy=ty/distance, front=smooth(age/STORM_TRAVEL);
      const sheaths = frame.takeBudget(frame.quality === "economy" ? 1 : 2);
      for (let i=0;i<sheaths;i++) {
        const local=streamEnergy(age*profile.tempo,timeline.seed,i+1), spread=body.radius*profile.spread;
        c.save(); c.translate(frame.star.x+ux*start,frame.star.y+uy*start); c.rotate(Math.atan2(uy,ux));
        c.globalAlpha=envelope*(.25+local*.6);
        const width=spread*(.72+local*.66)*(i ? .52 : 1);
        const offset=profile.kind==="braid" ? Math.sin(age*.8+i*3)*spread*.12 : i ? spread*.12 : 0;
        c.drawImage(volume.image,0,offset-width/2,length*front,width); c.restore();
      }
      const count=frame.quality==="economy" ? 8 : 18;
      for (let i=0;i<count;i++) {
        const variation=((i*17+seed)%71)/71, travel=STORM_TRAVEL*(.72+variation*.56);
        const progress=(age/travel+i/count)%1, launched=age-progress*travel;
        if (launched<0 || !frame.takeBudget(1)) continue;
        // Each packet keeps its own launch-time intercept; the flow never chases a moving target.
        frame.projectOrbit(body.orbitAngle+(timeline.startTime+launched+travel)*body.orbitSpeed,body.orbitRadius,point);
        const px=point.x*frame.scale,py=point.y*frame.scale,d=Math.hypot(px,py);
        if (d<=start+body.radius*1.5) continue;
        const vx=px/d,vy=py/d,range=d-start-body.radius*1.48,along=start+range*progress;
        const lane=((i*7+timeline.seed)%19/18-.5)*body.radius*profile.spread*progress;
        const pulse=streamEnergy(age*profile.tempo,timeline.seed,i);
        const packet=Math.min(range*(profile.kind==="fan" ? .08+variation*.12 : .14+variation*.18),48*frame.scale+8);
        const thickness=Math.max(.8,frame.scale*(profile.kind==="filaments" ? 1.1 : 1.7))*(.5+pulse*1.4+variation*.35);
        c.save();c.translate(frame.star.x+vx*along-vy*lane,frame.star.y+vy*along+vx*lane);c.rotate(Math.atan2(vy,vx));
        c.globalAlpha=envelope*smooth(progress/.12)*(1-smooth((progress-.85)/.15))*(.3+pulse*.7);
        c.drawImage(streak.image,-Math.min(packet,range*progress),-thickness/2,Math.min(packet,range*progress),thickness);c.restore();
      }
    }, dispose() { for(const image of [streak.image,volume.image]) {image.width=1;image.height=1;} } };
  },
};
