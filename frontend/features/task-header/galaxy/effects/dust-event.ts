import { makeLayer } from "../render/canvas.js";
import type { GalaxyEffectDefinition } from "./types.js";

/** A faint co-orbiting dust clump disperses along the orbital tangent. */
export const dustEvent: GalaxyEffectDefinition = {
  id: "passing-dust-clump", layer: "foreground",
  create() {
    const sprite = makeLayer(16, 16, 1), c = sprite.context;
    const glow = c.createRadialGradient(8,8,0,8,8,8); glow.addColorStop(0,"#e9d7b0"); glow.addColorStop(.2,"#c9b58f99"); glow.addColorStop(1,"#c9b58f00");
    c.fillStyle = glow; c.fillRect(0,0,16,16);
    const point = { x: 0, y: 0, depth: 0, perspective: 1 };
    return { render(frame) {
      const event = frame.events?.find(event => event.kind === "dust");
      if (!event || frame.reducedMotion || !frame.orbits.length) return;
      const count = frame.takeBudget(frame.quality === "economy" ? 4 : 8), progress = event.age / event.duration;
      const outer = frame.orbits[frame.orbits.length-1]!, radius = outer*.84;
      for (let i = 0; i < count; i++) {
        const drift = (i/count-.5)*.11*progress;
        frame.projectOrbit(event.angle + event.age*.025 + drift, radius + (i%3-1)*.008*progress, point);
        const size = (3+i%3)*frame.scale*point.perspective;
        frame.context.globalAlpha = Math.sin(progress*Math.PI)*(.5-i/count*.25);
        frame.context.drawImage(sprite.image,frame.star.x+point.x*frame.scale-size/2,frame.star.y+point.y*frame.scale-size/2,size,size);
      }
    }, dispose() { sprite.image.width = 1; sprite.image.height = 1; } };
  },
};
