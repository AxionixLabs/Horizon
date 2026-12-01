import { createDistantSky } from "../../frontend/features/task-header/galaxy/render/distant-sky.js";
import { paintAttention } from "../../frontend/features/task-header/galaxy/render/attention-markers.js";
import { planetWeather } from "../../frontend/features/task-header/galaxy/effects/planet-weather.js";
import { probe } from "../../frontend/features/task-header/galaxy/effects/probe.js";
import { paintRingGlints } from "../../frontend/features/task-header/galaxy/render/ring-glints.js";
import { createPlanetRings, disposePlanetRings, paintPlanetRings } from "../../frontend/features/task-header/galaxy/render/planet-rings.js";
import { ringOrientation } from "../../frontend/features/task-header/galaxy/math/ring-orientation.js";
import { neutralOrientation } from "../../frontend/features/task-header/galaxy/math/quaternion.js";
import type { CosmicEventKind } from "../../frontend/features/task-header/galaxy/effects/event-director.js";
import type { EffectFrame } from "../../frontend/features/task-header/galaxy/effects/types.js";
import type { DistantEventKind } from "../../frontend/features/task-header/galaxy/effects/distant-events.js";

const weather = planetWeather.create("app", 7), visitor = probe.create("app", 7);
const profile = { key: "test", style: "ice" as const, tilt: -.3, flatten: .55, color: [180, 220, 240] as const, seed: 3 };
const rings = createPlanetRings(profile), pose = ringOrientation(profile, neutralOrientation());
const sky = [createDistantSky(document.querySelector<HTMLElement>("#wanderer")!), createDistantSky(document.querySelector<HTMLElement>("#echo")!)];
for (const renderer of sky) renderer.resize(320, 240);
function pixels(canvas: HTMLCanvasElement) {
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let nonzero = 0, hash = 0, total = 0, energy = 0;
  for (let i = 0; i < data.length; i += 4) { if (data[i + 3]) nonzero++; total += data[i]! + data[i + 1]! + data[i + 2]! + data[i + 3]!; energy += (data[i]! + data[i + 1]! + data[i + 2]!) * data[i + 3]! / 255; hash = Math.imul(hash ^ data[i]!, 31) ^ data[i + 1]! ^ data[i + 2]! ^ data[i + 3]!; }
  return { nonzero, hash, total, energy };
}
function sample(kind: CosmicEventKind | "ocean", age: number, reducedMotion = false, logo = false, economy = false) {
  const canvas = document.querySelector<HTMLCanvasElement>(`#${kind} canvas`)!;
  const c = canvas.getContext("2d", { willReadFrequently: true })!; c.clearRect(0, 0, 320, 240);
  let remaining = economy ? 24 : 48;
  const frame: EffectFrame = { context: c, time: age, delta: .016, quality: economy ? "economy" : "normal", reducedMotion, width: 320, height: 240, scale: 1,
    star: { x: 45, y: 100, radius: 12, color: [180, 220, 240] },
    bodies: [{ id: "ocean", x: 175, y: 120, radius: 42, depth: 1, readyCount: 0, ocean: true, hasLogo: logo, hasRing: true, magneticTilt: -.3, orbitAngle: 1, orbitRadius: 1, orbitSpeed: .1, lightX: -.6, lightY: -.4, lightZ: Math.sqrt(.48) }],
    orbits: [], projectOrbit: (_angle, _radius, result) => result,
    events: kind === "ocean" ? [] : [{ kind, systemId: "app", bodyId: "ocean", age, duration: kind === "clouds" ? 22 : kind === "glint" ? 5 : 12, seed: kind === "clouds" ? 8 : 28, angle: 1, startTime: 0 }],
    takeBudget(count) { const granted = Math.min(count, remaining); remaining -= granted; return granted; },
  };
  c.save();
  if (kind === "probe") visitor.render(frame);
  else if (kind === "glint") {
    if (!reducedMotion) for (const front of [false, true]) paintRingGlints(c, profile, 175, 120, 42, pose, { x: -.6, y: -.4, z: Math.sqrt(.48) }, frame.events![0]!, front, frame.takeBudget(economy ? 1 : 3));
  } else weather.render(frame);
  c.restore();
  return { ...pixels(canvas), spent: (economy ? 24 : 48) - remaining };
}
function distant(kind: Exclude<DistantEventKind, "vacuum" | "supernova">, age: number, busy = false, economy = false) {
  const renderer = sky[kind === "wanderer" ? 0 : 1]!;
  renderer.render({ kind, age, duration: 20, seed: 17, startTime: 0 }, economy, busy);
  return pixels(document.querySelector<HTMLCanvasElement>(`#${kind} canvas`)!);
}
function decorate() {
  for (const kind of ["ocean", "clouds", "glint", "probe"] as const) {
    const c = document.querySelector<HTMLCanvasElement>(`#${kind} canvas`)!.getContext("2d")!;
    c.save(); c.globalCompositeOperation = "destination-over";
    const gradient = c.createRadialGradient(162, 107, 4, 180, 125, 46);
    gradient.addColorStop(0, "#355b6e"); gradient.addColorStop(.6, "#17394a"); gradient.addColorStop(1, "#08141e");
    c.fillStyle = gradient; c.beginPath(); c.arc(175, 120, 42, 0, Math.PI * 2); c.fill();
    if (kind === "glint") for (const front of [false, true]) paintPlanetRings(c, front ? rings.front : rings.back, 175, 120, 42, pose);
    c.restore();
  }
}
function dispose() {
  weather.dispose?.(); visitor.dispose?.(); disposePlanetRings(rings); for (const renderer of sky) renderer.dispose();
}
function distantPriority() {
  const start = distant("wanderer", 8), held = distant("wanderer", 8, true), first = distant("wanderer", 8.1, true);
  for (let i = 2; i <= 15; i++) distant("wanderer", 8 + i / 10, true);
  const dim = distant("wanderer", 9.5, true), heldDim = distant("wanderer", 9.5);
  for (let i = 1; i <= 15; i++) distant("wanderer", 9.5 + i / 10);
  return { start, held, first, dim, heldDim, recovered: distant("wanderer", 11) };
}
const markerCanvas = document.createElement("canvas"); markerCanvas.width = markerCanvas.height = 100;
function attention(kind: "blocked" | "paused" | "ready", time: number, reduced = false) {
  const c = markerCanvas.getContext("2d", { willReadFrequently: true })!; c.clearRect(0, 0, 100, 100);
  paintAttention(c, { angle: 1, blockedCount: Number(kind === "blocked"), pausedCount: Number(kind === "paused"), readyCount: Number(kind === "ready") }, 50, 50, 20, time, reduced);
  return { ...pixels(markerCanvas), center: c.getImageData(36, 36, 28, 28).data.some(value => value !== 0), opacity: c.globalAlpha };
}
export const effectsGallery = { sample, distant, distantPriority, attention, decorate, dispose, resizeSky: (w: number, h: number) => sky.forEach(renderer => renderer.resize(w, h)) };
declare global { interface Window { effectsGallery: typeof effectsGallery } }
window.effectsGallery = effectsGallery;
