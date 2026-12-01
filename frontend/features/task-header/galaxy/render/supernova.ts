import { smooth, supernovaEjectaPhase, supernovaFlow, supernovaPhase, supernovaRadius, type SupernovaVisit } from "../effects/supernova.js";
import { makeLayer } from "./canvas.js";
import { createSupernovaStructure } from "./supernova-structure.js";
import { SUPERNOVA_PALETTES } from "./supernova-texture.js";

const TAU = Math.PI * 2;
/** Cached cloud layers and paths share one evolving expansion; the remnant never swaps to an unrelated image. */
export function createSupernovaRenderer(c: CanvasRenderingContext2D) {
  const cache = new Map<number, ReturnType<typeof createSupernovaStructure>>();
  const halo = makeLayer(128, 128, 1), core = makeLayer(64, 64, 1);
  for (const [layer, color] of [[halo, "#85bddd"], [core, "#ffd6a0"]] as const) {
    const size = layer.image.width, center = size / 2;
    const glow = layer.context.createRadialGradient(center, center, 0, center, center, center);
    glow.addColorStop(0, "#fffaf1"); glow.addColorStop(.04, "#fff3dcea");
    glow.addColorStop(.16, `${color}a0`); glow.addColorStop(.4, `${color}2c`); glow.addColorStop(1, `${color}00`);
    layer.context.fillStyle = glow; layer.context.fillRect(0, 0, size, size);
  }
  return {
    retain(seeds: readonly number[]) {
      for (const [seed, structure] of cache) if (!seeds.includes(seed)) {
        structure.texture.dispose(); structure.puff.width = structure.puff.height = 1; cache.delete(seed);
      }
    },
    draw(event: SupernovaVisit, width: number, height: number, economy: boolean, priority: number) {
      let structure = cache.get(event.seed);
      if (!structure) { structure = createSupernovaStructure(event); cache.set(event.seed, structure); }
      if (structure.lastAge !== event.age) structure.texture.prepare();
      if (structure.texture.ready && !Number.isFinite(structure.readyAge)) structure.readyAge = event.age;
      if (!Number.isFinite(structure.lastAge) || event.age < structure.lastAge) structure.priority = priority;
      else structure.priority += (priority - structure.priority) * (1 - Math.exp(-Math.max(0, Math.min(.1, event.age - structure.lastAge)) * 3.5));
      structure.lastAge = event.age;
      const phase = supernovaPhase(event), design = event.design, palette = SUPERNOVA_PALETTES[design.palette]!;
      if (!phase.opacity) return;
      const size = supernovaRadius(width, height, design.scale), radius = size * phase.expansion;
      const alpha = phase.opacity * structure.priority, time = event.age;
      c.save(); c.translate(design.x * width, design.y * height);
      // The distant point brightens and tightens before it releases its envelope.
      const starSize = (18 + Math.sin(time * 2.2) * 2 + smooth(.03, .13, phase.t) * 12) * (1 - phase.collapse * .68);
      c.globalAlpha = alpha * phase.star; c.drawImage(core.image, -starSize, -starSize, starSize * 2, starSize * 2);
      if (phase.flash > 0) {
        const flare = size * (.20 + phase.flash * .60);
        c.globalAlpha = alpha * phase.flash * .88; c.drawImage(halo.image, -flare, -flare, flare * 2, flare * 2);
        c.globalAlpha = alpha * phase.flash; c.drawImage(core.image, -flare * .40, -flare * .40, flare * .80, flare * .80);
        c.save(); c.rotate(design.angle); c.strokeStyle = palette.light; c.lineCap = "round";
        // Tapered diffraction glints are local to the bright core, never a full-screen white flash.
        for (let ray = 0; ray < 6; ray++) {
          c.rotate(Math.PI / 3); c.globalAlpha = alpha * phase.flash * .22; c.lineWidth = 1.1;
          c.beginPath(); c.moveTo(4, 0); c.lineTo(flare * (ray % 2 ? .43 : .72), 0); c.stroke();
        }
        c.restore();
      }
      c.rotate(design.angle); c.scale(1, design.aspect);
      const flows = phase.cloud > 0 ? Array.from({ length: 4 }, (_, layer) => supernovaFlow(event, layer)) : [];
      const cloudReady = structure.texture.ready ? smooth(structure.readyAge, structure.readyAge + 1.2, time) : 0;
      if (cloudReady > 0 && phase.cloud > 0) {
        for (let layer = 0; layer < 3; layer++) {
          const flow = flows[layer]!, growth = radius * flow.spread;
          const texture = layer === 0 ? structure.texture.veil : layer === 1 ? structure.texture.gas : structure.texture.dust;
          c.save(); c.translate(flow.x * radius, flow.y * radius); c.rotate(flow.angle);
          c.transform(1, flow.shear, -flow.shear * .6, 1, 0, 0);
          c.globalAlpha = alpha * phase.cloud * cloudReady * (layer === 0 ? .9 : layer === 1 ? 1 - flow.erosion * .25 : .9);
          c.drawImage(texture, -growth, -growth, growth * 2, growth * 2); c.restore();
        }
      }
      if (radius > .1) {
        c.save(); c.scale(radius, radius); c.lineCap = "round"; c.lineJoin = "round";
        // Four cached filament groups drift separately through the gas; no per-frame mesh generation.
        if (phase.cloud > 0) for (let group = 0; group < 4; group++) {
          const flow = flows[group]!, shimmer = .8 + .2 * Math.sin(time * .16 + group + design.phase);
          c.save(); c.translate(flow.x * 1.4, flow.y * 1.4); c.rotate(flow.angle * 1.6);
          c.strokeStyle = group % 2 ? structure.cool : structure.warm;
          c.globalAlpha = alpha * phase.cloud * shimmer * .15 * (1 - flow.erosion * .6);
          c.lineWidth = .7 / size; c.stroke(structure.clouds[group]!); c.restore();
        }
        if (phase.cloud > 0) for (let i = 0; i < structure.strands.length; i += economy ? 8 : 4) {
          const strand = structure.strands[i]!, flow = flows[Math.floor(i / 4) % 4]!;
          const swirl = Math.sin(time * .055 + i + design.phase) * .035;
          const drift = 1 + flow.erosion * .12;
          c.save(); c.translate(strand.x * drift + flow.x, strand.y * drift + flow.y); c.rotate(strand.angle + swirl);
          c.globalAlpha = alpha * phase.cloud * (.25 + .1 * Math.sin(time * .09 + i)) * (1 - flow.erosion * .65);
          c.drawImage(structure.puff, -strand.gasSize / 2, -strand.gasSize / 3, strand.gasSize, strand.gasSize * .67); c.restore();
        }
        if (phase.shock > 0) {
          c.strokeStyle = palette.light; c.globalAlpha = alpha * phase.shock * .17;
          c.lineWidth = 1.1 / size; c.stroke(structure.shock);
          c.scale(1.12, 1.12); c.globalAlpha *= .3; c.lineWidth = 4 / size; c.stroke(structure.shock);
        }
        c.restore();
      }
      if (phase.ejecta > 0) for (let i = 0; i < structure.strands.length; i += economy ? 2 : 1) {
        const strand = structure.strands[i]!, motion = supernovaEjectaPhase(time, event.duration, strand.traits);
        const travel = size * motion.expansion;
        if (travel < .1 || motion.opacity <= 0) continue;
        c.save(); c.rotate(motion.turn); c.scale(travel, travel); c.lineCap = "round";
        c.strokeStyle = i % 3 ? structure.warm : structure.cool;
        c.globalAlpha = alpha * motion.opacity * .15; c.lineWidth = strand.width * 3 / size; c.stroke(strand.path);
        c.globalAlpha = alpha * motion.opacity * .23; c.lineWidth = strand.width * .65 / size; c.stroke(strand.path);
        c.save(); c.translate(strand.x, strand.y); c.rotate(strand.angle + motion.turn);
        c.globalAlpha = alpha * motion.opacity * .95;
        c.drawImage(structure.puff, -strand.gasSize * .6, -strand.gasSize * .35, strand.gasSize * 1.2, strand.gasSize * .7); c.restore();
        // Sparse hot fragments stay embedded in the gas instead of marking every spoke tip.
        if (i % 5 === 0) {
          c.globalAlpha = alpha * motion.opacity * .45;
          c.drawImage(core.image, strand.x - 6 / size, strand.y - 6 / size, 12 / size, 12 / size);
        }
        c.restore();
      }
      if (design.style === "ring") {
        // Circumstellar gas exists before the flash; the shock lights its knots in succession.
        const ring = size * .57, hit = smooth(.27, .5, phase.t);
        c.strokeStyle = structure.cool; c.lineWidth = .7;
        c.save(); c.rotate(.2);
        c.globalAlpha = alpha * (.06 + hit * .15); c.beginPath(); c.ellipse(0, 0, ring, ring * .52, 0, 0, TAU); c.stroke();
        for (let i = 0; i < 24; i++) {
          const a = i / 24 * TAU, lit = smooth(.27 + i % 5 * .018, .36 + i % 5 * .018, phase.t);
          const x = Math.cos(a) * ring, y = Math.sin(a) * ring * .52;
          c.globalAlpha = alpha * lit * (.5 + Math.sin(a * 7 + time * .2) * .12);
          c.drawImage(core.image, x - 7, y - 7, 14, 14);
        }
        c.restore();
      }
      if (phase.core > 0) {
        const pulse = .7 + .3 * Math.sin(time * 1.4 + design.phase), r = 7 + pulse * 2;
        c.globalAlpha = alpha * phase.core * (.45 + pulse * .2); c.drawImage(halo.image, -r, -r, r * 2, r * 2);
      }
      c.restore();
    },
    dispose() {
      for (const structure of cache.values()) { structure.texture.dispose(); structure.puff.width = structure.puff.height = 1; } cache.clear();
      halo.image.width = halo.image.height = core.image.width = core.image.height = 1;
    },
  };
}
