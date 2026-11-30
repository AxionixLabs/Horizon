import { disruptionSize, smoothRange, type TidalDisruption } from "../effects/tidal-disruption.js";
import { variation } from "../effects/variation.js";
import { makeLayer } from "./canvas.js";
import type { AccretionPose } from "./accretion-disk.js";

function jetTexture() {
  const layer = makeLayer(96, 256, 1), pixels = layer.context.createImageData(96, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 96; x++) {
    const t = y / 255, width = 1.5 + 18 * t, dx = x - 47.5;
    const veil = Math.exp(-((dx / width) ** 2) * 1.8);
    const structure = .65 + .20 * Math.sin(y * .17 + dx * .3) + .15 * Math.sin(y * .31 - dx * .13);
    const alpha = veil * structure * smoothRange(t, 0, .1) * (1 - smoothRange(t, .65, 1)), i = (y * 96 + x) * 4;
    pixels.data[i] = 145 + (1 - t) * 85; pixels.data[i + 1] = 199 + (1 - t) * 40; pixels.data[i + 2] = 244;
    pixels.data[i + 3] = alpha * 145;
  }
  layer.context.putImageData(pixels, 0, 0); return layer.image;
}

/** Continuous plasma with distinct beam shapes. Size never increases canvas bounds or concurrency. */
export function createTidalJets(c: CanvasRenderingContext2D, glow: HTMLCanvasElement) {
  const sheath = jetTexture(), gradient = c.createLinearGradient(0, 14, 0, 190);
  gradient.addColorStop(0, "#fff4ce00"); gradient.addColorStop(.1, "#fff4dcea");
  gradient.addColorStop(.27, "#c3e5ffac"); gradient.addColorStop(.65, "#5fa9d86a"); gradient.addColorStop(1, "#7bb9dc00");
  return {
    draw(event: TidalDisruption, strength: number, economy: boolean, pose: AccretionPose) {
      if (strength <= 0) return;
      const { age, seed, jetStyle } = event, size = disruptionSize(event.starScale);
      const progress = age * 28 / event.duration, travel = smoothRange(progress, 13, 17);
      const width = size.width * (jetStyle === "pencil" ? .46 : jetStyle === "knotted" ? 1 : 1.16);
      const length = size.length * travel * Math.sqrt(1 - pose.inclination ** 2), offset = variation(seed, 11) * Math.PI * 2;
      const pulse = jetStyle === "knotted" ? .78 + .22 * Math.sin(age * 1.25 + offset) ** 2 : .92 + .08 * Math.sin(age * .8 + offset);
      const center = (u: number) => jetStyle === "precessing" ? Math.sin(u * 5 - age * .65 + offset) * u * u * 18 * width : 0;
      const lanes = economy ? 3 : jetStyle === "pencil" ? 3 : 6;
      c.save(); c.rotate(pose.angle);
      for (const side of [-1, 1]) {
        c.save(); c.scale(side === 1 ? 1 : .78, side === 1 ? 1 : -.62);
        const alpha = strength * size.brightness * pulse * (side === 1 ? 1 : .55);
        c.globalAlpha = alpha;
        const strips = jetStyle === "precessing" ? (economy ? 6 : 10) : 1;
        for (let i = 0; i < strips; i++) {
          const u = i / strips;
          c.drawImage(sheath, 0, u * 256, 96, 256 / strips,
            center(u + .5 / strips) - 40 * width, 14 + u * length, 80 * width, length / strips + .5);
        }
        c.strokeStyle = gradient; c.lineWidth = jetStyle === "pencil" ? .9 : 1.3;
        c.globalAlpha = alpha * .85; c.beginPath();
        for (let i = 0; i <= 24; i++) {
          const u = i / 24, x = center(u), y = 17 + u * length;
          if (i) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.stroke();
        for (let lane = 0; lane < lanes; lane++) {
          c.globalAlpha = alpha * .25; c.lineWidth = .55; c.beginPath();
          for (let i = 0; i <= 24; i++) {
            const u = i / 24, y = 18 + u * length;
            const x = center(u) + width * (Math.sin(u * 14 - age * 1.5 + lane * 2.1) * (1 + u * 4) + (lane - (lanes - 1) / 2) * u * 2);
            if (i) c.lineTo(x, y); else c.moveTo(x, y);
          }
          c.stroke();
        }
        const knots = jetStyle === "knotted" ? (economy ? 3 : 5) : 3;
        for (let i = 0; i < knots; i++) {
          const u = ((progress - 13) * .22 + i / knots + variation(seed, 12) * .1) % 1;
          const x = center(u), y = 22 + u * (length - 10), radius = (5 + u * 9) * width;
          c.globalAlpha = alpha * Math.sin(u * Math.PI) * (jetStyle === "knotted" ? .82 : .4);
          c.drawImage(glow, x - radius, y - radius * 1.4, radius * 2, radius * 2.8);
          if (jetStyle === "knotted") {
            c.strokeStyle = "#d7edff"; c.lineWidth = .65; c.globalAlpha *= .42;
            c.beginPath(); c.ellipse(x, y, radius * .75, radius * .22, 0, 0, Math.PI * 2); c.stroke();
          }
        }
        c.restore();
      }
      c.restore();
    },
    dispose() { sheath.width = sheath.height = 1; },
  };
}
