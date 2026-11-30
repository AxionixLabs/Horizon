import { disruptionPhase, smoothRange, type TidalDisruption } from "../effects/tidal-disruption.js";
import { variation } from "../effects/variation.js";
import { makeLayer } from "./canvas.js";

const TAU = Math.PI * 2;
export const DEBRIS_SIZE = { width: 500, height: 400, x: 250, y: 200 } as const;

function lightTexture(cool: boolean) {
  const layer = makeLayer(96, 96, 1), c = layer.context;
  const glow = c.createRadialGradient(48, 48, 0, 48, 48, 48);
  glow.addColorStop(0, "#fffef5"); glow.addColorStop(.045, "#fff6dcfa");
  glow.addColorStop(.14, cool ? "#bedfff9f" : "#ffd69cbd");
  glow.addColorStop(.35, cool ? "#62aeea2d" : "#fda04c37"); glow.addColorStop(1, "#b98d6800");
  c.fillStyle = glow; c.fillRect(0, 0, 96, 96);
  return layer.image;
}

function jetTexture() {
  const layer = makeLayer(96, 256, 1), pixels = layer.context.createImageData(96, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 96; x++) {
    const t = y / 255, width = 1.5 + 18 * t, dx = x - 47.5;
    const veil = Math.exp(-((dx / width) ** 2) * 1.8);
    const structure = .65 + .20 * Math.sin(y * .17 + dx * .3) + .15 * Math.sin(y * .31 - dx * .13);
    const alpha = veil * structure * smoothRange(t, 0, .1) * (1 - smoothRange(t, .65, 1)), i = (y * 96 + x) * 4;
    pixels.data[i] = 145 + (1 - t) * 85; pixels.data[i + 1] = 199 + (1 - t) * 40; pixels.data[i + 2] = 244;
    pixels.data[i + 3] = alpha * 125;
  }
  layer.context.putImageData(pixels, 0, 0); return layer.image;
}

/** One curved fallback stream; fragments follow the same curve, rather than exploding radially. */
function streamPoint(u: number, lane: number, seed: number) {
  const angle = 3.12 + u * 5.9, radius = 22 + 137 * (1 - u) ** 2;
  const ripple = Math.sin(u * 19 + lane * 1.9 + variation(seed, 4) * TAU) * lane * .19;
  return { x: Math.cos(angle) * (radius + ripple), y: Math.sin(angle) * radius * .3 + lane * .28 * (1 - u) };
}

/** All resources are cached; the burst uses bounded paths and sprites, never CSS blur or frame-time randomness. */
export function createTidalDebris() {
  const layer = makeLayer(DEBRIS_SIZE.width, DEBRIS_SIZE.height, 1.5);
  layer.image.className = "galaxy-tidal-debris";
  const warm = lightTexture(false), cool = lightTexture(true), sheath = jetTexture(), c = layer.context;
  const jetGradient = c.createLinearGradient(0, 14, 0, 184);
  jetGradient.addColorStop(0, "#fff4ce00"); jetGradient.addColorStop(.10, "#fff4dcea");
  jetGradient.addColorStop(.27, "#c3e5ffac"); jetGradient.addColorStop(.65, "#5fa9d86a"); jetGradient.addColorStop(1, "#7bb9dc00");
  let lastKey = "";

  function jets(age: number, strength: number, seed: number, economy: boolean) {
    const travel = smoothRange(age, 13, 17);
    c.save(); c.rotate(-.16);
    for (const side of [-1, 1]) {
      c.save(); c.scale(side === 1 ? 1 : .78, side === 1 ? 1 : -.62);
      c.globalAlpha = strength * (side === 1 ? 1 : .55);
      // Gaussian gas density has no triangular edge. Fine strands and moving shocks sit inside it.
      c.drawImage(sheath, -40, 14, 80, 178 * travel);
      c.globalAlpha *= .85;
      c.strokeStyle = jetGradient; c.lineWidth = 1.15;
      c.beginPath(); c.moveTo(0, 17); c.lineTo(0, 180 * travel); c.stroke();
      const lanes = economy ? 3 : 5;
      for (let lane = 0; lane < lanes; lane++) {
        c.globalAlpha = strength * .18 * (side === 1 ? 1 : .55);
        c.lineWidth = .55; c.beginPath();
        for (let i = 0; i <= 24; i++) {
          const u = i / 24, y = 18 + u * 160 * travel;
          const x = Math.sin(u * 14 - age * 1.5 + lane * 2.1) * (1 + u * 5) + (lane - (lanes - 1) / 2) * u * 2;
          if (i) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.stroke();
      }
      for (let i = 0; i < (economy ? 3 : 5); i++) {
        const t = ((age - 13) * .24 + i * .2 + variation(seed, 11) * .1) % 1;
        const y = 22 + t * 150 * travel, size = 7 + t * 14;
        c.globalAlpha = strength * Math.sin(t * Math.PI) * .48 * (side === 1 ? 1 : .55);
        c.drawImage(cool, -size / 2, y - size, size, size * 2);
      }
      c.restore();
    }
    c.restore();
  }

  return {
    canvas: layer.image,
    render(event: TidalDisruption | undefined, economy: boolean, priority: number) {
      const key = event ? `${event.seed}/${event.age}/${economy}/${priority}` : "none";
      if (key === lastKey) return false;
      lastKey = key; c.clearRect(0, 0, DEBRIS_SIZE.width, DEBRIS_SIZE.height);
      if (!event) return true;
      const { age, seed } = event, phase = disruptionPhase(age);
      c.save(); c.translate(DEBRIS_SIZE.x, DEBRIS_SIZE.y);
      c.globalCompositeOperation = "lighter";
      // Business signals retain visual priority without interrupting this continuous episode.
      c.save(); c.globalAlpha = phase.heat * .7 * priority;
      c.drawImage(warm, -80, -80, 160, 160); c.restore();
      jets(age, phase.jet * priority, seed, economy);
      c.save(); c.rotate(-.16);
      const head = smoothRange(age, 0, 13) * .58;
      if (phase.stream > 0) {
        const lanes = economy ? 7 : 13;
        for (let lane = 0; lane < lanes; lane++) {
          c.strokeStyle = lane % 3 === 0 ? "#fff2ce" : lane % 3 === 1 ? "#efac67" : "#e47943";
          c.globalAlpha = phase.stream * priority * (lane === 6 ? .72 : .12);
          c.lineWidth = lane === 6 ? 1.25 : .5;
          c.beginPath();
          const from = Math.max(0, head - .34), to = Math.min(1, head + smoothRange(age, 5, 14) * .65);
          for (let i = 0; i <= 72; i++) {
            const u = from + (to - from) * i / 72, p = streamPoint(u, lane - (lanes - 1) / 2, seed);
            if (i) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y);
          }
          c.stroke();
        }
        // Advected fragments retain their direction and taper into the accretion disk.
        for (let i = 0; i < (economy ? 16 : 32); i++) {
          const u = ((age - 5) * .085 + variation(seed, i + 20)) % 1;
          const p = streamPoint(u, (variation(seed, i + 60) - .5) * 10, seed);
          c.globalAlpha = phase.stream * Math.sin(u * Math.PI) * priority * .7;
          const size = 2 + variation(seed, i + 100) * 4;
          c.drawImage(warm, p.x - size * 2, p.y - size / 2, size * 4, size);
        }
      }
      if (phase.star > 0) {
        const p = streamPoint(head, 0, seed), next = streamPoint(head + .005, 0, seed);
        c.save(); c.translate(p.x, p.y); c.rotate(Math.atan2(next.y - p.y, next.x - p.x));
        c.globalAlpha = phase.star * priority;
        const size = 33 + variation(seed, 3) * 9, stretch = phase.stretch;
        c.drawImage(warm, -size * (.5 + stretch * 1.8), -size * (.5 - stretch * .38), size * (1 + stretch * 3.6), size * (1 - stretch * .76));
        c.fillStyle = "#fff1cb";
        c.beginPath(); c.ellipse(0, 0, 2.1 + stretch * 15, Math.max(.35, 2.1 - stretch * 1.8), 0, 0, TAU); c.fill();
        c.restore();
      }
      c.restore(); c.restore(); return true;
    },
    dispose() { for (const image of [layer.image, warm, cool, sheath]) image.width = image.height = 1; },
  };
}
