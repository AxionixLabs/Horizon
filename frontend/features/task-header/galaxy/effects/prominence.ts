import { makeLayer } from "../render/canvas.js";
import { CORONA_RADIUS, CORONA_SAMPLES, coronaProfile } from "./corona-profile.js";
import type { GalaxyEffectDefinition } from "./types.js";

/** Three independently shaped coronae; cached radiation plus bounded plasma knots. */
export const prominence: GalaxyEffectDefinition = {
  id: "stellar-prominence", layer: "corona",
  create(systemId, seed) {
    const profile = coronaProfile(systemId, seed), color = profile.color.join(",");
    const { image, context: c } = makeLayer(256, 256, 1);
    c.translate(128, 128); c.lineCap = "round";
    for (const path of profile.paths) {
      if (profile.family !== "magnetic-arcs") {
        // Open field lines form tapered plumes, with a wider, broken crown on the gold star.
        c.fillStyle = `rgba(${color},${profile.family === "crown" ? .095 : .065})`;
        c.beginPath();
        for (const side of [1, -1]) {
          for (let step = 0; step <= CORONA_SAMPLES; step++) {
            const i = side === 1 ? step : CORONA_SAMPLES - step;
            const x = path.points[i*2]!, y = path.points[i*2+1]!, radius = Math.hypot(x,y);
            const width = (profile.family === "crown" ? 7 : 3.8) * (1-i/CORONA_SAMPLES) ** 1.4;
            const px = x-y/radius*width*side, py = y+x/radius*width*side;
            if (side === 1 && step === 0) c.moveTo(px,py); else c.lineTo(px,py);
          }
        }
        c.closePath(); c.fill();
      }
      for (const [width, alpha] of [[8, .04], [3, .14], [1, .58]]) {
        for (let i = 1; i <= CORONA_SAMPLES; i++) {
          const t = i / CORONA_SAMPLES;
          const taper = profile.family === "magnetic-arcs" ? .45 + .55 * Math.sin(t * Math.PI) : 1 - t * .9;
          c.lineWidth = width! * path.width * taper;
          c.strokeStyle = `rgba(${color},${alpha! * (profile.family === "magnetic-arcs" ? .9 : taper)})`;
          c.beginPath(); c.moveTo(path.points[(i-1)*2]!,path.points[(i-1)*2+1]!);
          c.lineTo(path.points[i*2]!,path.points[i*2+1]!); c.stroke();
        }
      }
    }
    return {
      render(frame) {
        if (!frame.takeBudget(1)) return;
        const flare = frame.events?.find(event => event.kind === "flare");
        const energy = flare && !frame.reducedMotion ? Math.sin(Math.PI * flare.age / flare.duration) ** 2 : 0;
        const t = frame.reducedMotion ? 0 : frame.time, c = frame.context, scale = frame.star.radius / CORONA_RADIUS;
        c.translate(frame.star.x, frame.star.y); c.rotate(profile.rotation); c.scale(scale, scale);
        c.globalAlpha = .80 + energy * .20; c.drawImage(image, -128, -128);
        const knots = frame.takeBudget(frame.quality === "economy" ? 2 : profile.family === "magnetic-arcs" ? 3 : 4);
        c.strokeStyle = `rgb(${color})`; c.lineCap = "round";
        for (let k = 0; k < knots; k++) {
          const path = profile.paths[k * 2 % profile.paths.length]!;
          const progress = (t * path.speed + k * .237 + seed % 19 / 19) % 1;
          const position = progress * (CORONA_SAMPLES - 3), index = Math.floor(position), mix = position - index;
          const x = path.points[index*2]! * (1-mix) + path.points[(index+1)*2]! * mix;
          const y = path.points[index*2+1]! * (1-mix) + path.points[(index+1)*2+1]! * mix;
          c.globalAlpha = Math.sin(progress * Math.PI) ** 2 * (.54 + energy * .46);
          c.lineWidth = path.width * (1.3 + energy * .8);
          c.beginPath(); c.moveTo(x,y); c.lineTo(path.points[(index+2)*2]!,path.points[(index+2)*2+1]!); c.stroke();
        }
      },
      dispose() { image.width = 1; image.height = 1; },
    };
  },
};
