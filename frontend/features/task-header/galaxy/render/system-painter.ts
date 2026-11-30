import { paintAttention } from "./attention-markers.js";
import { rgba } from "../math/geometry.js";
import { paintBody } from "./body-renderer.js";
import { stellarDirection } from "../math/celestial-light.js";
import { diskOverlap } from "../math/satellites.js";
import { SURFACE_SIZE, surfaceSample } from "./stellar-surface.js";
import type { Textures } from "./assets.js";
import type { PlanetView, SystemView } from "./system-view.js";
import { refreshProjection } from "./system-view.js";
const compareDepth = (a: PlanetView, b: PlanetView) => a.position.depth - b.position.depth;

function paintFocus(view: SystemView, front: boolean) {
  const c = view.canvas.context;
  c.save(); c.strokeStyle = rgba(view.system.color, front ? .82 : .42); c.lineWidth = front ? 1.25 : .85;
  for (const node of view.nodes) {
    const path = front ? node.orbitFront : node.orbitBack;
    if (node.focus > 0 && path) { c.globalAlpha = node.focus * node.focus * (3 - 2 * node.focus); c.stroke(path); }
  }
  c.restore();
}

export function paintSystem(view: SystemView, textures: Textures, economy: boolean, reducedMotion: boolean) {
  const syncTargets = view.projectionDirty || reducedMotion;
  refreshProjection(view);
  const c = view.canvas.context, scale = view.layout.scale * view.zoom, time = view.time, coreRadius = view.coreRadius * view.zoom;
  c.clearRect(0, 0, view.width, view.height);
  const nodes = view.nodes, frame = view.frame;
  for (const node of nodes) {
    const p = view.project(node.planet.angle + time * node.planet.speed, node.planet.radius, node.position);
    node.body.x = view.cx + p.x * scale; node.body.y = view.cy + p.y * scale;
    node.body.radius = node.planet.size * scale * p.perspective; node.body.depth = p.depth;
    const light = stellarDirection(view.project,node.planet.angle+time*node.planet.speed,node.light);
    node.body.lightX=light.x;node.body.lightY=light.y;node.body.lightZ=light.z;
    node.body.magneticTilt = view.project.planeTilt + (node.planet.texture % 5 - 2) * .12;
  }
  nodes.sort(compareDepth);
  // Match canvas painter order. Numeric depth changing alone is not a new stacking order.
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!, z = node.position.depth < 0 ? 200 - nodes.length + index : 201 + index;
    if (z !== node.z) { node.z = z; node.button.style.zIndex = String(z); node.attention.style.zIndex = String(500 + index); }
  }
  frame.time = time; frame.delta = Math.max(0, view.time - view.lastEffectTime); frame.reducedMotion = reducedMotion;
  frame.quality = economy ? "economy" : "normal"; frame.width = view.width; frame.height = view.height; frame.scale = scale;
  frame.star.x = view.cx; frame.star.y = view.cy; frame.star.radius = coreRadius; frame.star.color = view.system.color;
  const cloudWidth = Math.min(view.width-4, view.system.radius * view.layout.scale * 4.6), cloudHeight = cloudWidth * .6;
  c.save(); c.translate(view.cx,view.cy); c.rotate(view.system.tilt * .5); c.drawImage(view.nebula.back,-cloudWidth/2,-cloudHeight/2,cloudWidth,cloudHeight); c.restore();
  view.effects.begin(economy); view.effects.render("background", frame);
  c.drawImage(view.back, 0, 0, view.width, view.height);
  paintFocus(view, false);
  const drawPlanet = (node: PlanetView) => {
    const { planet, position: p } = node, r = planet.size * scale * p.perspective, x = view.cx + p.x * scale, y = view.cy + p.y * scale;
    paintBody(view,node,textures,time,reducedMotion);
    paintAttention(c, planet, x, y, r, time, reducedMotion);
    if (planet.taskCount > 0 && !planet.ring) {
      const size = (r + 5) * 1.5; c.drawImage(view.taskRing, x - size, y - size, size * 2, size * 2);
      const a = time * .5 + planet.angle; c.fillStyle = rgba(view.system.color, .9); c.fillRect(x + Math.cos(a) * (r + 5) - 1, y + Math.sin(a) * (r + 5) * .5 - 1, 2, 2);
    }
    if (node.selected) { c.strokeStyle = rgba(view.system.color, .7); c.lineWidth = .75; c.beginPath(); c.arc(x, y, r + 9, 0, Math.PI * 2); c.stroke(); }
    // Canvas motion stays continuous. Invisible hit targets can lag by at most .25px per axis.
    const hitX = x - node.hit, hitY = y - node.hit;
    if (syncTargets || !Number.isFinite(node.hitX) || Math.abs(hitX - node.hitX) >= .25 || Math.abs(hitY - node.hitY) >= .25) {
      const transform = `translate3d(${hitX.toFixed(2)}px,${hitY.toFixed(2)}px,0)`;
      if (node.transform !== transform) { node.transform = transform; node.button.style.transform = transform; }
      node.hitX = hitX; node.hitY = hitY;
    }
    if (planet.attentionCount) {
      const badgeX = Math.max(6 - view.x, Math.min(x + r + 7, view.viewport.width - view.x - 42));
      const badgeY = Math.max(6 - view.y, Math.min(y - r - 20, view.viewport.height - view.y - 32));
      const badgeTransform = `translate3d(${badgeX.toFixed(2)}px,${badgeY.toFixed(2)}px,0)`;
      if (node.attention.style.transform !== badgeTransform) node.attention.style.transform = badgeTransform;
    }
  };
  for (const node of nodes) if (node.position.depth < 0) drawPlanet(node);
  const cloudShiftX=view.project.normal.x*12,cloudShiftY=view.project.normal.y*9;
  c.save();c.translate(view.cx+cloudShiftX,view.cy+cloudShiftY);c.rotate(view.system.tilt*.5);c.drawImage(view.nebula.front,-cloudWidth/2,-cloudHeight/2,cloudWidth,cloudHeight);c.restore();
  view.effects.render("corona", frame);
  const pad = view.core.pad * view.zoom;
  let covered=0;
  for(const node of nodes) if(node.position.depth>0) covered+=diskOverlap(coreRadius,node.body.radius,Math.hypot(node.body.x-view.cx,node.body.y-view.cy));
  c.globalAlpha=1-Math.min(.55,covered/(Math.PI*coreRadius*coreRadius)*.55);
  c.drawImage(view.core.image, view.cx - pad, view.cy - pad, pad * 2, pad * 2);c.globalAlpha=1;
  if (view.surface) {
    const sample = surfaceSample(reducedMotion ? 0 : time * view.theme.surfaceSpeed, economy), r = coreRadius;
    c.globalAlpha = 1 - sample.blend;
    c.drawImage(view.surface, sample.frame * SURFACE_SIZE, 0, SURFACE_SIZE, SURFACE_SIZE, view.cx - r, view.cy - r, r * 2, r * 2);
    if (sample.blend) {
      c.globalAlpha = sample.blend;
      c.drawImage(view.surface, sample.next * SURFACE_SIZE, 0, SURFACE_SIZE, SURFACE_SIZE, view.cx - r, view.cy - r, r * 2, r * 2);
    }
    c.globalAlpha = 1;
  }
  if (view.starSelected) { c.save(); c.strokeStyle = rgba(view.system.color, .38); c.lineWidth = .75; c.setLineDash([2, 5]); c.beginPath(); c.arc(view.cx, view.cy, coreRadius + 11, 0, Math.PI * 2); c.stroke(); c.restore(); }
  c.drawImage(view.front, 0, 0, view.width, view.height);
  paintFocus(view, true);
  for (const node of nodes) if (node.position.depth >= 0) drawPlanet(node);
  view.effects.render("foreground", frame); view.lastEffectTime = view.time;
}

