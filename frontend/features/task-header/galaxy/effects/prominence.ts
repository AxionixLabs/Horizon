import { makeLayer } from "../render/canvas.js";
import { CORONA_RADIUS, CORONA_SAMPLES, coronaProfile } from "./corona-profile.js";
import { createCoronaMotion } from "./corona-motion.js";
import type { CoronaStrand } from "./corona-motion.js";
import type { GalaxyEffectDefinition } from "./types.js";

/** Batch tapered ribbons into one fill; economic mode keeps every strand at half resolution. */
function ribbon(c: CanvasRenderingContext2D, strand: CoronaStrand, width: number, step: number) {
  const { points, widths } = strand;
  for (let side = 1; side >= -1; side -= 2) {
    for (let n = 0; n <= CORONA_SAMPLES; n += step) {
      const i = side === 1 ? n : CORONA_SAMPLES - n;
      const before = Math.max(0, i - step), after = Math.min(CORONA_SAMPLES, i + step);
      const dx = points[after * 2]! - points[before * 2]!, dy = points[after * 2 + 1]! - points[before * 2 + 1]!;
      const offset = width * strand.width * strand.brightness * widths[i]! * side / (Math.hypot(dx, dy) || 1);
      const x = points[i * 2]! - dy * offset, y = points[i * 2 + 1]! + dx * offset;
      if (side === 1 && n === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
  }
  c.closePath();
}

/** Soft radiation is cached; the visible corona evolves independently around anchored feet. */
export const prominence: GalaxyEffectDefinition = {
  id: "stellar-prominence", layer: "corona",
  create(systemId, seed) {
    const profile = coronaProfile(systemId, seed), motion = createCoronaMotion(profile, seed), color = profile.color.join(",");
    const { image, context } = makeLayer(256, 256, 1);
    const glow = context.createRadialGradient(128, 128, CORONA_RADIUS * .8, 128, 128, CORONA_RADIUS * 2.7);
    glow.addColorStop(0, `rgba(${color},.14)`); glow.addColorStop(.3, `rgba(${color},.045)`); glow.addColorStop(1, `rgba(${color},0)`);
    context.fillStyle = glow; context.fillRect(0, 0, 256, 256);
    return {
      render(frame) {
        if (!frame.takeBudget(1)) return;
        const flare = frame.events?.find(event => event.kind === "flare");
        const energy = flare && !frame.reducedMotion ? Math.sin(Math.PI * Math.max(0, Math.min(1, flare.age / flare.duration))) ** 2 : 0;
        const time = frame.reducedMotion ? 0 : frame.time, economy = frame.quality === "economy";
        const c = frame.context, scale = frame.star.radius / CORONA_RADIUS;
        c.translate(frame.star.x, frame.star.y); c.rotate(profile.rotation); c.scale(scale, scale);
        c.globalAlpha = 1; c.drawImage(image, -128, -128);
        const layers = frame.takeBudget(2);
        if (!layers) return;
        const strands = motion.sample(time, energy, flare?.seed, economy), step = economy ? 4 : 2;
        if (layers === 2) {
          c.fillStyle = `rgba(${color},${profile.family === "crown" ? .12 : .095})`; c.beginPath();
          for (const strand of strands) ribbon(c, strand, profile.family === "crown" ? 6 : 3.8, step);
          c.fill();
        }
        c.fillStyle = `rgba(${color},.62)`; c.beginPath();
        for (const strand of strands) ribbon(c, strand, profile.family === "crown" ? .65 : .5, step);
        c.fill();
        const streams = frame.takeBudget(economy ? 2 : 3);
        c.strokeStyle = `rgb(${color})`; c.lineCap = "round";
        for (let k = 0; k < streams; k++) {
          const strand = strands[k * 2 % strands.length]!, progress = strand.flow;
          // A short continuous train slides along the changing path; ends fade before wrapping.
          const from = progress * (CORONA_SAMPLES - 8), to = from + 7;
          c.globalAlpha = Math.min(1, Math.sin(progress * Math.PI) ** 2 * strand.brightness);
          c.lineWidth = strand.width * (profile.family === "magnetic-arcs" ? 1.4 : 1.05);
          c.beginPath();
          for (let n = 0; n <= 4; n++) {
            const position = from + (to - from) * n / 4;
            const index = Math.floor(position / step) * step, mix = (position - index) / step, next = Math.min(CORONA_SAMPLES, index + step);
            const x = strand.points[index * 2]! * (1 - mix) + strand.points[next * 2]! * mix;
            const y = strand.points[index * 2 + 1]! * (1 - mix) + strand.points[next * 2 + 1]! * mix;
            if (n === 0) c.moveTo(x, y); else c.lineTo(x, y);
          }
          c.stroke();
        }
      },
      dispose() { image.width = 1; image.height = 1; },
    };
  },
};
