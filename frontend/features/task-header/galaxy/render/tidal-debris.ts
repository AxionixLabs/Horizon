import { DISRUPTION_PROFILES, disruptionPhase, disruptionSize, smoothRange, type TidalDisruption } from "../effects/tidal-disruption.js";
import { variation } from "../effects/variation.js";
import { makeLayer } from "./canvas.js";
import type { AccretionPose } from "./accretion-disk.js";
import { createTidalJets } from "./tidal-jets.js";

const TAU = Math.PI * 2;
export const DEBRIS_SIZE = { width: 500, height: 600, x: 250, y: 300 } as const;

function lightTexture(cool: boolean) {
  const layer = makeLayer(96, 96, 1), c = layer.context;
  const glow = c.createRadialGradient(48, 48, 0, 48, 48, 48);
  glow.addColorStop(0, "#fffef5"); glow.addColorStop(.045, "#fff6dcfa");
  glow.addColorStop(.14, cool ? "#bedfff9f" : "#ffd69cbd");
  glow.addColorStop(.35, cool ? "#62aeea2d" : "#fda04c37"); glow.addColorStop(1, "#b98d6800");
  c.fillStyle = glow; c.fillRect(0, 0, 96, 96);
  return layer.image;
}

/** The fan broadens after disruption, then its lanes converge on the same inner disk. */
function streamPoint(u: number, lane: number, event: TidalDisruption, pose: AccretionPose) {
  const profile = DISRUPTION_PROFILES[event.style];
  const spread = profile.spread * event.starScale * Math.sin(u * Math.PI);
  const angle = 3.12 + u * profile.turns + lane * spread * .009;
  const radius = 22 + 137 * (1 - u) ** 2 + lane * spread * .9;
  const ripple = Math.sin(u * 19 + lane * 1.9 + variation(event.seed, 4) * TAU) * lane * .19;
  return { x: Math.cos(angle) * (radius + ripple), y: (Math.sin(angle) * radius * profile.inclination + lane * spread * (1 - u)) * (.75 + pose.inclination) };
}

/** Cached sprites and bounded paths share the engine clock; project stars are never destroyed. */
export function createTidalDebris() {
  const layer = makeLayer(DEBRIS_SIZE.width, DEBRIS_SIZE.height, 1.5);
  layer.image.className = "galaxy-tidal-debris";
  const warm = lightTexture(false), cool = lightTexture(true), c = layer.context, jets = createTidalJets(c, cool);
  let lastKey = "";
  return {
    canvas: layer.image,
    render(event: TidalDisruption | undefined, economy: boolean, priority: number, pose: AccretionPose) {
      const key = event ? `${event.seed}/${event.style}/${event.jetStyle}/${event.starScale}/${event.age}/${event.duration}/${economy}/${priority}/${pose.angle}/${pose.inclination}` : "none";
      if (key === lastKey) return false;
      lastKey = key; c.clearRect(0, 0, DEBRIS_SIZE.width, DEBRIS_SIZE.height);
      if (!event) return true;
      const { seed, style, starScale } = event, phase = disruptionPhase(event), energy = disruptionSize(starScale);
      const age = event.age * 28 / event.duration, sprite = style === "stream" ? cool : warm;
      c.save(); c.translate(DEBRIS_SIZE.x, DEBRIS_SIZE.y); c.globalCompositeOperation = "lighter";
      c.save(); c.globalAlpha = phase.heat * .7 * energy.brightness * priority;
      c.drawImage(warm, -80, -80, 160, 160); c.restore();
      jets.draw(event, phase.jet * priority, economy, pose);
      c.save(); c.rotate(pose.angle); c.scale(1, variation(seed, 7) > .5 ? -1 : 1);
      const head = smoothRange(age, 0, 13) * .58;
      if (phase.stream > 0) {
        const lanes = economy ? 7 : style === "fan" ? 17 : style === "stream" ? 9 : 11, middle = (lanes - 1) / 2;
        const steps = economy ? 40 : 56;
        for (let lane = 0; lane < lanes; lane++) {
          c.strokeStyle = style === "stream" ? (lane % 2 ? "#94bedd" : "#d6edff") : lane % 3 === 0 ? "#fff2ce" : lane % 3 === 1 ? "#efac67" : "#e47943";
          c.globalAlpha = phase.stream * energy.brightness * priority * (lane === middle ? .72 : style === "fan" ? .22 : .16);
          c.lineWidth = lane === middle ? 1.25 : .6; c.beginPath();
          const from = Math.max(0, head - .34), to = Math.min(1, head + smoothRange(age, 5, 14) * .65);
          for (let i = 0; i <= steps; i++) {
            const u = from + (to - from) * i / steps, p = streamPoint(u, lane - middle, event, pose);
            if (i) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y);
          }
          c.stroke();
        }
        const fragments = economy ? Math.ceil(energy.fragments / 2) : energy.fragments;
        for (let i = 0; i < fragments; i++) {
          const u = ((age - 5) * .085 + variation(seed, i + 20)) % 1;
          const lane = (variation(seed, i + 60) - .5) * 12, p = streamPoint(u, lane, event, pose);
          c.globalAlpha = phase.stream * Math.sin(u * Math.PI) * priority * energy.brightness * .75;
          const size = (2 + variation(seed, i + 100) * 4) * starScale;
          c.save(); c.translate(p.x, p.y);
          const next = streamPoint(Math.min(1, u + .005), lane, event, pose);
          c.rotate(Math.atan2(next.y - p.y, next.x - p.x));
          c.drawImage(sprite, -size * 2, -size / 2, size * 4, size); c.restore();
        }
      }
      if (phase.star > 0) {
        const p = streamPoint(head, 0, event, pose), next = streamPoint(head + .005, 0, event, pose);
        c.save(); c.translate(p.x, p.y); c.rotate(Math.atan2(next.y - p.y, next.x - p.x));
        c.globalAlpha = phase.star * priority;
        const size = 36 * starScale, stretch = phase.stretch, length = style === "stream" ? 4.8 : style === "fan" ? 2.4 : 3.6;
        const w = size * (1 + stretch * length), h = size * (1 - stretch * .76);
        c.drawImage(sprite, -w / 2, -h / 2, w, h);
        c.fillStyle = style === "stream" ? "#e3f4ff" : "#fff1cb";
        c.beginPath(); c.ellipse(0, 0, (2.1 + stretch * length * 4) * starScale, Math.max(.35, (2.1 - stretch * 1.8) * starScale), 0, 0, TAU); c.fill();
        c.restore();
      }
      c.restore(); c.restore(); return true;
    },
    dispose() { jets.dispose(); for (const image of [layer.image, warm, cool]) image.width = image.height = 1; },
  };
}
