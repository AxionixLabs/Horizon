import { SYSTEM_THEMES } from "../model/system-themes.js";
import { createSystemNebula } from "./system-nebula.js";
import { makeLayer } from "./canvas.js";
import { PLANET_EFFECT_EXTENT } from "../model/config.js";
import { clamp, createProjection, projectPoint, rgba, sampleProjection, systemLayout } from "../math/geometry.js";
import { hashId } from "../model/model.js";
import { createPlanetSprite, disposePlanetSprite, resizePlanetSprite, type PlanetSprite } from "./planet-sprite.js";
import { detailResolution } from "../math/celestial-light.js";
import { coronaProfile } from "../effects/corona-profile.js";
import { createStellarSurface } from "./stellar-surface.js";
import { createPlanetRings, disposePlanetRings, type RingImages } from "./planet-rings.js";
import { ringOrientation } from "../math/ring-orientation.js";
import { createEffectStack } from "../effects/registry.js";
import { neutralOrientation, normalizeOrientation, orientationDistance, ZOOM_LIMITS } from "../math/quaternion.js";
import { cameraZoom } from "../math/orientation.js";
import type { EffectBody, GalaxyEffectDefinition } from "../effects/types.js";
import type { CosmicEvent } from "../effects/event-director.js";
import type { Layout, Orientation, Planet, Point, Selection, StarSystem } from "../model/types.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export interface PlanetView { planet: Planet; button: HTMLButtonElement; attention: HTMLButtonElement; hit: number; position: Point; light: { x:number; y:number; z:number }; body: Mutable<EffectBody>; sprite: PlanetSprite; z: number; selected: boolean; transform: string; hitX: number; hitY: number; focus: number; ringPose: ReturnType<typeof ringOrientation>; orbitBack: Path2D | null; orbitFront: Path2D | null }
const visualKeys = ["radius", "angle", "size", "speed", "spinPeriod", "texture", "material", "color", "logoUrl"] as const;
function attribute(element: HTMLElement, name: string, value: string) { if (element.getAttribute(name) !== value) element.setAttribute(name, value); }

export function createSystemView(system: StarSystem, effects: readonly GalaxyEffectDefinition[]) {
  const group = document.createElement("div"); group.className = "galaxy-system"; group.dataset.scene = system.id;
  const canvas = makeLayer(1, 1, 1); canvas.image.setAttribute("aria-hidden", "true"); group.append(canvas.image);
  const star = document.createElement("button"); star.type = "button"; star.className = "galaxy-star";
  star.dataset.system = system.id; star.setAttribute("aria-label", `查看 ${system.name} 星系任务`); group.append(star);
  const taskRing = makeLayer(96, 96, 1), rc = taskRing.context;
  rc.strokeStyle = rgba(system.color, .22); rc.lineWidth = .75; rc.beginPath(); rc.ellipse(48, 48, 32, 16, -.25, 0, Math.PI * 2); rc.stroke();
  return { system, group, canvas, star, taskRing: taskRing.image, planets: new Map<string, PlanetView>(),
    effects: createEffectStack(effects, system.id, hashId(system.id)),
    nodes: [] as PlanetView[], project: createProjection(system), orientation: neutralOrientation(), interactive: false,
    fitSamples: new Float64Array(96 * 3), orbitSamples: new Float64Array(129 * 3),
    projectionDirty: true, footprint: new Path2D(), bounds: { left: 0, right: 1, top: 0, bottom: 1 }, cacheKey: "", starSelected: false,
    theme: SYSTEM_THEMES[system.id], nebula: createSystemNebula(SYSTEM_THEMES[system.id]), ringImages: new Map<string, RingImages>(),
    frame: { context: canvas.context, time: 0, delta: 0, reducedMotion: false, quality: "normal" as "normal" | "economy", orbits: system.rings, projectOrbit: createProjection(system),
      width: 1, height: 1, scale: 1, star: { x: 0, y: 0, radius: 1, color: system.color }, bodies: [] as Mutable<EffectBody>[], events: [] as readonly CosmicEvent[] },
    layout: { x: 0, y: 0, scale: 1, alpha: 1, depth: 1, parallax: 1 } as Layout, time: 0, gain: 1, lastEffectTime: 0, dirty: true, inView: true,
    surface: createStellarSurface(SYSTEM_THEMES[system.id],coronaProfile(system.id,hashId(system.id))),
    x: 0, y: 0, width: 1, height: 1, cx: 0, cy: 0, coreRadius: 1, zoom: 1, viewport: { width: 1, height: 1 },
    back: makeLayer(1, 1, 1).image, front: makeLayer(1, 1, 1).image, core: { image: makeLayer(1, 1, 1).image, pad: 0 } };
}
export type SystemView = ReturnType<typeof createSystemView>;

function updateHitAreas(view: SystemView) {
  for (const node of view.planets.values()) {
    const perspective = view.system.perspective / Math.sqrt(1 - view.system.flatten ** 2);
    const hit = Math.max(16, node.planet.size * view.layout.scale / (1 - perspective) + 5);
    if (node.hit !== hit || !node.button.style.width) {
      node.hit = hit;
      node.button.style.width = `${hit * 2}px`; node.button.style.height = `${hit * 2}px`;
    }
  }
}

export function updateSelection(view: SystemView, scope: Selection) {
  const starSelected = scope.kind === "business" && scope.business === view.system.id;
  if (view.starSelected !== starSelected) { view.starSelected = starSelected; view.dirty = true; }
  attribute(view.star, "aria-pressed", String(starSelected));
  for (const node of view.nodes) {
    const selected = node.planet.action.kind === "project" && scope.kind === "project" && scope.projectId === node.planet.action.projectId;
    if (node.selected !== selected) { node.selected = selected; view.dirty = true; }
    if (node.planet.action.kind === "external") node.button.removeAttribute("aria-pressed"); else attribute(node.button, "aria-pressed", String(selected));
  }
}

export function updateSystemView(view: SystemView, system: StarSystem, scope: Selection) {
  view.system = system; view.project = createProjection(system, view.orientation);
  view.frame.orbits = system.rings; view.frame.projectOrbit = view.project;
  attribute(view.star, "aria-label", `查看 ${system.name} 星系任务`);
  let structureChanged = false;
  const ids = new Set(system.planets.map(planet => planet.id));
  for (const [id, node] of view.planets) if (!ids.has(id)) { disposePlanetSprite(node.sprite); node.button.remove(); node.attention.remove(); view.planets.delete(id); structureChanged = true; }
  for (const planet of system.planets) {
    let node = view.planets.get(planet.id);
    if (!node) {
      const button = document.createElement("button"); button.type = "button"; button.className = "galaxy-planet";
      button.dataset.node = planet.id;
      const attention = document.createElement("button"); attention.type = "button"; attention.className = "galaxy-attention";
      attention.dataset.attentionNode = planet.id; attention.setAttribute("aria-haspopup", "dialog");
      const hit = document.createElement("span"); hit.className = "galaxy-planet-hit"; hit.setAttribute("aria-hidden", "true"); button.append(hit);
      node = { planet, button, attention, hit: 16, position: { x: 0, y: 0, depth: 0, perspective: 1 }, light: { x: 1, y: 0, z: 0 }, sprite: createPlanetSprite(), z: 0, selected: false, transform: "", hitX: NaN, hitY: NaN, focus: 0, ringPose: ringOrientation(planet.ring, view.orientation), orbitBack: null, orbitFront: null,
        body: { id: planet.id, material: planet.material, x: 0, y: 0, radius: 0, depth: 0, readyCount: 0, orbitAngle: planet.angle, orbitRadius: planet.radius, orbitSpeed: planet.speed, magneticTilt: 0, hasRing: Boolean(planet.ring) } };
      view.planets.set(planet.id, node); view.group.append(button, attention); structureChanged = true;
    } else {
      // Configuration changes are infrequent; compare here, never in the animation loop.
      const ringChanged = JSON.stringify(node.planet.ring) !== JSON.stringify(planet.ring);
      const appearanceChanged = JSON.stringify(node.planet.appearance) !== JSON.stringify(planet.appearance);
      const geometryChanged = visualKeys.some(key => node!.planet[key] !== planet[key]);
      if (ringChanged && node.planet.ring) {
        const images = view.ringImages.get(node.planet.ring.key);
        if (images) disposePlanetRings(images);
        view.ringImages.delete(node.planet.ring.key);
      }
      if (appearanceChanged) node.sprite.phase = -1;
      if (ringChanged || geometryChanged) view.cacheKey = "";
      if (ringChanged || appearanceChanged || geometryChanged || (node.planet.taskCount > 0) !== (planet.taskCount > 0) || node.planet.readyCount !== planet.readyCount || node.planet.blockedCount !== planet.blockedCount || node.planet.pausedCount !== planet.pausedCount) view.dirty = true;
    }
    if (planet.ring && !view.ringImages.has(planet.ring.key)) view.ringImages.set(planet.ring.key, createPlanetRings(planet.ring));
    node.planet = planet; node.body.material = planet.material; node.body.hasRing = Boolean(planet.ring);
    node.body.ocean = planet.appearance?.material === "ocean" || planet.material === "verdant";
    node.body.hasLogo = Boolean(planet.logoUrl); node.body.spinPeriod = planet.spinPeriod;
    node.body.readyCount = planet.readyCount;
    node.body.orbitAngle = planet.angle; node.body.orbitRadius = planet.radius; node.body.orbitSpeed = planet.speed;
    attribute(node.button, "data-ready", String(planet.readyCount));
    const summary = [[planet.blockedCount, "待修复"], [planet.pausedCount, "已暂停"], [planet.readyCount, "待推进"]].filter(([count]) => count).map(([count, label]) => `${count} 项${label}`).join("，");
    node.attention.hidden = planet.action.kind !== "project" || !planet.attentionCount;
    node.attention.dataset.kind = planet.blockedCount ? "blocked" : planet.pausedCount ? "paused" : "ready";
    const countLabel = planet.attentionCount > 99 ? "99+" : String(planet.attentionCount);
    if (node.attention.textContent !== countLabel) node.attention.textContent = countLabel;
    attribute(node.attention, "aria-label", `${planet.label} 注意队列，${planet.attentionCount} 项任务，${summary}`);
    attribute(node.attention, "title", `${planet.label} · ${summary}`);
    const restrictedModule = planet.action.kind === "module" && !planet.available;
    node.button.disabled = !planet.available && !restrictedModule && planet.action.kind !== "external";
    if (planet.action.kind === "external" && !planet.available) attribute(node.button, "aria-disabled", "true"); else node.button.removeAttribute("aria-disabled");
    if (planet.action.kind === "module") attribute(node.button, "aria-haspopup", "dialog"); else node.button.removeAttribute("aria-haspopup");
    if (planet.action.kind === "external") attribute(node.button, "role", "link"); else node.button.removeAttribute("role");
    const applicationLabel = [planet.application?.ownerName, planet.application?.recentTask?.title].filter(Boolean).join("，");
    const actionLabel = planet.action.kind === "external" ? `${planet.label}，${planet.available ? "在新标签页打开" : "未配置访问地址"}` : planet.action.kind === "module" ? (restrictedModule ? `${planet.label}，未授权，查看访问提示` : `进入${planet.label}页面`) : `查看 ${planet.label} 任务${summary ? `，${summary}` : ""}`;
    attribute(node.button, "aria-label", `${actionLabel}${applicationLabel ? `，${applicationLabel}` : ""}`);
    node.button.removeAttribute("title");
    if (node.button.firstElementChild!.textContent !== planet.mark) node.button.firstElementChild!.textContent = planet.mark;
  }
  const liveRings = new Set(system.planets.flatMap(planet => planet.ring ? [planet.ring.key] : []));
  for (const [key, images] of view.ringImages) if (!liveRings.has(key)) { disposePlanetRings(images); view.ringImages.delete(key); }
  if (structureChanged) { view.nodes = [...view.planets.values()]; view.frame.bodies = view.nodes.map(node => node.body); view.dirty = true; }
  updateSelection(view, scope);
}

export function setSystemOrientation(view: SystemView, orientation: Orientation) {
  const next = normalizeOrientation(orientation);
  if (orientationDistance(view.orientation, next) < 1e-14) return false;
  view.orientation = next; view.interactive = true; view.projectionDirty = true; view.dirty = true;
  view.group.dataset.orientation = JSON.stringify(next);
  return true;
}

/** Rebuild only this view's paths and existing orbit rasters; retain all canvas allocations. */
export function refreshProjection(view: SystemView) {
  if (!view.projectionDirty) return;
  view.project = createProjection(view.system, view.orientation); view.frame.projectOrbit = view.project;
  view.zoom = cameraZoom(view.system, view.orientation, { x: view.x + view.cx, y: view.y + view.cy, scale: view.layout.scale, ...view.viewport }, view.fitSamples);
  view.group.dataset.zoom = String(view.zoom);
  const scale = view.layout.scale * view.zoom;
  const point = { x: 0, y: 0, depth: 0, perspective: 1 };
  const samples = sampleProjection(view.project, view.orbitSamples, view.project.frontAngle, Math.PI / 64);
  const bounds = view.bounds; bounds.left = bounds.top = Infinity; bounds.right = bounds.bottom = -Infinity;
  for (const node of view.nodes) {
    if (node.planet.ring) node.ringPose = ringOrientation(node.planet.ring, view.orientation);
    const cos = Math.cos(node.ringPose.tilt), sin = Math.sin(node.ringPose.tilt), flatten = node.ringPose.flatten;
    const padX = node.planet.size * Math.max(PLANET_EFFECT_EXTENT, node.planet.ring ? 2.2 * Math.hypot(cos, flatten * sin) : 1);
    const padY = node.planet.size * Math.max(PLANET_EFFECT_EXTENT, node.planet.ring ? 2.2 * Math.hypot(sin, flatten * cos) : 1);
    node.orbitBack = new Path2D(); node.orbitFront = new Path2D();
    for (const front of [false, true]) {
      const path = front ? node.orbitFront : node.orbitBack;
      for (let i = 0; i <= 64; i++) {
        const offset = (i + (front ? 0 : 64)) * 3;
        const x = view.cx + samples[offset]! * node.planet.radius * scale, y = view.cy + samples[offset + 1]! * node.planet.radius * scale;
        const ex = padX * scale * samples[offset + 2]! + 3, ey = padY * scale * samples[offset + 2]! + 3;
        bounds.left = Math.min(bounds.left, x - ex); bounds.right = Math.max(bounds.right, x + ex);
        bounds.top = Math.min(bounds.top, y - ey); bounds.bottom = Math.max(bounds.bottom, y + ey);
        if (i) path.lineTo(x, y); else path.moveTo(x, y);
      }
    }
  }
  if (!view.nodes.length) { bounds.left = view.cx - 20; bounds.right = view.cx + 20; bounds.top = view.cy - 20; bounds.bottom = view.cy + 20; }
  for (const front of [false, true]) {
    const c = (front ? view.front : view.back).getContext("2d")!;
    c.clearRect(0, 0, view.width, view.height);
    c.strokeStyle = rgba(view.system.color, front ? view.theme.orbitFront : view.theme.orbitBack); c.lineWidth = front ? view.theme.orbitWidth : .55;
    for (const node of view.nodes) c.stroke((front ? node.orbitFront : node.orbitBack)!);
  }
  const outer = Math.max(0, ...view.system.rings); view.footprint = new Path2D();
  for (let i = 0; i <= 128; i++) {
    view.project(i / 128 * Math.PI * 2, outer, point);
    const x = view.cx + point.x * scale, y = view.cy + point.y * scale;
    if (i) view.footprint.lineTo(x, y); else view.footprint.moveTo(x, y);
  }
  view.footprint.closePath(); view.projectionDirty = false;
}

export function configureSystemView(view: SystemView, width: number, height: number, dpr: number) {
  view.viewport = { width, height };
  const offsetX = view.x - view.layout.x + view.cx, offsetY = view.y - view.layout.y + view.cy;
  const { system, group } = view, layout = systemLayout(system, width, height); view.layout = layout;
  view.x = layout.x - view.cx + offsetX; view.y = layout.y - view.cy + offsetY;
  group.style.transform = `translate3d(${view.x}px,${view.y}px,0)`;
  group.style.opacity = String(layout.alpha); group.style.zIndex = String(Math.round(400 / layout.depth));
  const largestPlanet = Math.max(0, ...system.planets.map(planet => planet.size * Math.max(PLANET_EFFECT_EXTENT, planet.ring ? 2.45 : 1)));
  const key = [layout.scale, dpr, system.radius, system.tilt, system.flatten, system.perspective, system.color.join(","), system.rings.join(","), largestPlanet, view.interactive].join("|");
  if (key === view.cacheKey) {
    const zoom = cameraZoom(system, view.orientation, { x: view.x + view.cx, y: view.y + view.cy, scale: layout.scale, width, height }, view.fitSamples);
    if (Math.abs(zoom - view.zoom) > .000001) { view.projectionDirty = true; view.dirty = true; }
    updateHitAreas(view); return;
  }
  view.cacheKey = key;
  for(const node of view.nodes) {
    const resolution=detailResolution(node.planet.size*2*layout.scale*ZOOM_LIMITS.max,dpr);
    resizePlanetSprite(node.sprite,resolution);
    if(node.planet.ring) {
      const ringResolution=resolution===256?320:160, images=view.ringImages.get(node.planet.ring.key)!;
      if(images.resolution!==ringResolution) {disposePlanetRings(images);view.ringImages.set(node.planet.ring.key,createPlanetRings(node.planet.ring,ringResolution));}
    }
  }
  const maxRadius = Math.max(0, ...system.rings), maxSize = largestPlanet * layout.scale / (1 - system.perspective) + 24;
  let ex = 0, ey = 0;
  for (let i = 0; i < 128; i++) { const p = projectPoint(system, i / 128 * Math.PI * 2, maxRadius); ex = Math.max(ex, Math.abs(p.x * layout.scale)); ey = Math.max(ey, Math.abs(p.y * layout.scale)); }
  if (view.interactive) {
    // Promote once on first manipulation, then reuse a bounded envelope for every angle.
    const extent = system.radius * maxRadius * layout.scale / (1 - system.perspective / Math.sqrt(1 - system.flatten ** 2));
    ex = Math.max(ex, extent * ZOOM_LIMITS.max);
    ey = Math.max(ey, extent * ZOOM_LIMITS.max);
  }
  view.coreRadius = clamp(14 * layout.scale * view.theme.starScale, 8, 35);
  view.cx = Math.ceil(Math.max(ex + maxSize, view.coreRadius * 5 + 2)); view.cy = Math.ceil(Math.max(ey + maxSize, view.coreRadius * 5 + 2));
  view.x = layout.x - view.cx + offsetX; view.y = layout.y - view.cy + offsetY;
  view.width = view.cx * 2; view.height = view.cy * 2;
  group.style.width = `${view.width}px`; group.style.height = `${view.height}px`;
  view.canvas.image.width = Math.ceil(view.width * dpr); view.canvas.image.height = Math.ceil(view.height * dpr); view.canvas.context.setTransform(dpr, 0, 0, dpr, 0, 0);
  makeLayer(view.width, view.height, dpr, view.back); makeLayer(view.width, view.height, dpr, view.front);
  view.projectionDirty = true; refreshProjection(view);
  const r = view.coreRadius, pad = r * 5 + 2, layer = makeLayer(pad * 2, pad * 2, dpr, view.core.image), c = layer.context, color = system.color;
  c.translate(pad, pad);
  const halo = c.createRadialGradient(0, 0, r * .5, 0, 0, r * 5); halo.addColorStop(0, rgba(color, .32)); halo.addColorStop(.3, rgba(color, .09)); halo.addColorStop(1, rgba(color, 0));
  c.fillStyle = halo; c.fillRect(-pad, -pad, pad * 2, pad * 2);
  const light = c.createRadialGradient(0, 0, 0, 0, 0, r); light.addColorStop(0, view.theme.core[0]); light.addColorStop(.45, view.theme.core[0]); light.addColorStop(.82, view.theme.core[1]); light.addColorStop(1, view.theme.core[2]);
  c.fillStyle = light; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill(); c.strokeStyle = rgba(color, .6); c.lineWidth = .6; c.stroke();
  view.core = { image: layer.image, pad };
  const hit = Math.max(16, r); view.star.style.width = `${hit * 2}px`; view.star.style.height = `${hit * 2}px`; view.star.style.transform = `translate(${view.cx - hit}px,${view.cy - hit}px)`;
  updateHitAreas(view);
  view.x = layout.x - view.cx + offsetX; view.y = layout.y - view.cy + offsetY;
  group.style.transform = `translate3d(${view.x}px,${view.y}px,0)`;
  view.inView = true; view.dirty = true;
}

export function disposeSystemView(view: SystemView) {
  try { view.effects.dispose(); } finally {
    for (const node of view.nodes) disposePlanetSprite(node.sprite);
    for (const images of view.ringImages.values()) disposePlanetRings(images); view.ringImages.clear();
    view.group.remove(); view.planets.clear(); view.nodes.length = 0; view.frame.bodies.length = 0;
    for (const image of [view.canvas.image, view.back, view.front, view.core.image, view.taskRing, view.surface, view.nebula.back,view.nebula.front]) if (image) { image.width = 1; image.height = 1; }
  }
}
