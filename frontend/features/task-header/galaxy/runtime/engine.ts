import { loadTextures } from "../render/assets.js";
import { createDeepSpace } from "../render/deep-space.js";
import { createDistantSky } from "../render/distant-sky.js";
import { blackHolePlacement, createBlackHoleRenderer } from "../render/black-hole.js";
import { createBlackHoleAnchor } from "../ui/black-hole-anchor.js";
import { createSupernovaLinks } from "../ui/supernova-links.js";
import { advanceOrbit, focusOpacity } from "../math/orbit-motion.js";
import { PERFORMANCE } from "../model/config.js";
import { GalaxyModel } from "../model/model.js";
import { bindInteractions } from "./interactions.js";
import { createFrameScheduler } from "./frame-scheduler.js";
import { RenderBudget } from "./render-budget.js";
import { createPlanetAnnotation } from "../ui/planet-annotation.js";
import { EventDirector, sessionEventSeed } from "../effects/event-director.js";
import { configureSystemView, createSystemView, disposeSystemView, setSystemOrientation, updateSelection, updateSystemView, type SystemView } from "../render/system-view.js";
import { paintSystem } from "../render/system-painter.js";
import { axisAngle, interpolate, neutralOrientation, normalizeOrientation, orientationDistance, turn } from "../math/quaternion.js";
import type { GalaxyEffectDefinition } from "../effects/types.js";
import type { Activity, EngineCallbacks, EngineInput, GalaxyEngine, Orientation, Quaternion } from "../model/types.js";

export function createGalaxyEngine(root: HTMLElement, initialEffects: readonly GalaxyEffectDefinition[], callbacks: EngineCallbacks): GalaxyEngine {
  const model = new GalaxyModel(), views = new Map<string, SystemView>(), shapes = new Map<string, string>(), layoutDirty = new Set<SystemView>();
  let input: EngineInput = { model: { projects: [], businesses: [], taskCount: 0 }, scope: { kind: "all" }, entries: [] };
  let effects = initialEffects, activity: Activity = { active: false, paused: false, reducedMotion: false };
  let disposed = false, failed = false, ready = false, lastTime = 0, width = 0, height = 0, dpr = 1;
  let pendingSize: { width: number; height: number } | null = null;
  let hovered = "", focused = "", hoveredNode = "", focusedNode = "", dragging = "", lastInteracted = "";
  const budget = new RenderBudget();
  const eventSeed = sessionEventSeed(), director = new EventDirector(eventSeed);
  const orientations = new Map<string, { value: Orientation; smooth: boolean }>();
  const coasts = new Map<string, { axis: Quaternion; speed: number; age: number }>();
  const camera = { x: 0, y: 0 }, aim = { x: 0, y: 0 };
  const scheduler = createFrameScheduler(tick);
  const stop = () => { scheduler.cancel(); lastTime = 0; };
  const fail = () => { if (disposed || failed) return; failed = true; stop(); callbacks.onError(); };
  const guarded = (action: () => void) => { if (disposed || failed) return; try { action(); } catch { fail(); } };
  const requestDraw = (dirty = false) => {
    if (dirty) for (const view of views.values()) view.dirty = true;
    if (!disposed && !failed && activity.active && (width && height || pendingSize?.width && pendingSize.height)) scheduler.request();
  };
  const assets = loadTextures(() => requestDraw(true), url => {
    for (const view of views.values()) if (view.nodes.some(node => node.planet.logoUrl === url)) view.dirty = true;
    requestDraw();
  });
  const background = createDeepSpace(root);
  const distantSky = createDistantSky(root);
  let blackHoleHeld = false, supernovaHeld = false;
  let blackHoleName = "黑洞", supernovaName = "超新星";
  const supernovaLinks = createSupernovaLinks(root, held => {
    supernovaHeld = held; requestDraw();
  });
  const blackHole = createBlackHoleRenderer(eventSeed), blackHoleAnchor = createBlackHoleAnchor(root, blackHole.canvas, blackHole.debrisCanvas, held => {
    if (blackHoleHeld === held) return;
    blackHoleHeld = held; requestDraw();
  });
  let blackHoleTime = 0;
  const distantField = () => {
    const hole = blackHolePlacement(width, height);
    const obstacles = [{ x: hole.x + 80 * hole.scale, y: hole.y + 56 * hole.scale, radius: 85 * hole.scale }];
    for (const view of views.values()) if (view.inView) {
      obstacles.push({ x: view.x + view.cx, y: view.y + view.cy, radius: view.coreRadius + 24 });
      for (const body of view.frame.bodies) obstacles.push({ x: view.x + body.x, y: view.y + body.y, radius: body.radius + 12 });
    }
    return { width, height, obstacles };
  };
  const annotation = createPlanetAnnotation(root);
  const flushLayout = () => {
    if (pendingSize) {
      const box = pendingSize; pendingSize = null;
      if (box.width && box.height) {
        const nextDpr = Math.min(devicePixelRatio || 1, box.width < 650 ? 1 : PERFORMANCE.maxDpr, Math.sqrt(PERFORMANCE.maxPixels / (box.width * box.height)));
        if (width !== box.width || height !== box.height || dpr !== nextDpr) {
          width = box.width; height = box.height; dpr = nextDpr;
          distantSky.resize(width, height);
          blackHoleAnchor.resize(width, height);
          root.classList.toggle("is-compact", width < 650);
          for (const view of views.values()) layoutDirty.add(view);
        }
      }
    }
    if (!width || !height) return;
    for (const view of layoutDirty) {
      configureSystemView(view, width, height, dpr);
    }
    layoutDirty.clear();
  };
  const flushOrientations = (elapsed: number) => {
    for (const [id, target] of orientations) {
      const view = views.get(id);
      if (!view) { orientations.delete(id); continue; }
      const ease = target.smooth ? 1 - Math.exp(-elapsed / 70) : 1;
      const value = interpolate(view.orientation, target.value, ease);
      const done = !target.smooth || orientationDistance(value, target.value) < .000005;
      const promoted = view.interactive;
      const changed = setSystemOrientation(view, done ? target.value : value);
      if (changed && !promoted) layoutDirty.add(view);
      if (done || !changed && elapsed > 0) orientations.delete(id);
    }
    for (const [id, coast] of coasts) {
      const view = views.get(id);
      if (!view || activity.paused || activity.reducedMotion || coast.age >= 240) { coasts.delete(id); continue; }
      const a = Math.exp(-coast.age / 65), b = Math.exp(-(coast.age + elapsed) / 65);
      setSystemOrientation(view, turn(view.orientation, axisAngle(coast.axis.x, coast.axis.y, coast.axis.z, coast.speed * 65 * (a-b))));
      coast.age += elapsed;
    }
  };
  function tick(time: number) {
    if (disposed || failed || !activity.active) { lastTime = 0; return; }
    guarded(() => {
      const start = performance.now();
      unbind.flush();
      const maintenance = Boolean(pendingSize || layoutDirty.size || orientations.size || coasts.size);
      flushLayout();
      const elapsed = lastTime ? Math.min(100, time - lastTime) : 0; lastTime = time;
      flushOrientations(elapsed); flushLayout();
      const moving = !activity.paused && !activity.reducedMotion;
      const drawMotion = budget.next(elapsed);
      const ease = activity.reducedMotion ? 1 : 1 - Math.exp(-elapsed / 105);
      let unsettled = orientations.size > 0 || coasts.size > 0, drew = false;
      const dx = aim.x - camera.x, dy = aim.y - camera.y;
      if (Math.abs(dx) > .02 || Math.abs(dy) > .02) { camera.x += dx * ease; camera.y += dy * ease; unsettled = true; }
      else { camera.x = aim.x; camera.y = aim.y; }
      background.update(camera.x, camera.y);
      const sources = [];
      for (const view of views.values()) {
        const held = view.system.id === hovered || view.system.id === focused || view.system.id === dragging;
        if (view.inView && moving && !held) advanceOrbit(view, elapsed); else view.gain = 0;
        sources.push({ id: view.system.id, time: view.time, available: moving && view.inView && !held, visible: view.inView, bodies: view.frame.bodies,orbits:view.system.rings });
      }
      const ambientActive = !hovered && !focused && !dragging && !supernovaHeld;
      const blackHoleMoving = moving && !blackHoleHeld;
      director.update(sources, moving ? elapsed / 1000 : 0, budget.economy || width < 650, activity.reducedMotion, ambientActive, blackHoleMoving, distantField);
      // Inspection holds the entire distant image, including brightness and quality changes.
      // Layout and an emptied event still repaint so resizing and reduced motion remain correct.
      if (moving && ambientActive && drawMotion || maintenance || !director.distantEvent && !director.distantRemnants.length) {
        drew = distantSky.render(director.distantEvent, budget.economy || width < 650, director.events.some(event => event.kind === "storm" || event.kind === "comet"), director.distantRemnants);
        supernovaLinks.update([...(director.distantEvent?.kind === "supernova" ? [director.distantEvent] : []), ...director.distantRemnants], width, height);
      }
      if (blackHoleMoving) { blackHoleTime += elapsed / 1000; unsettled = true; }
      if (!blackHoleHeld && drawMotion || maintenance || !moving) drew = blackHole.render(blackHoleTime, activity.reducedMotion, director.tidalEvent, budget.economy || width < 650, director.events.some(event => event.kind === "storm")) || drew;
      for (const view of views.values()) {
        if (!view.inView) continue;
        const held = view.system.id === hovered || view.system.id === focused || view.system.id === dragging, animate = moving && !held;
        view.frame.events = director.forSystem(view.system.id);
        const inspected = focused === view.system.id ? focusedNode : hovered === view.system.id ? hoveredNode : "";
        let focusPending = false;
        for (const node of view.nodes) {
          const target = inspected ? node.planet.id === inspected : node.selected;
          const opacity = focusOpacity(node.focus, target, elapsed, activity.paused || activity.reducedMotion);
          if (opacity !== node.focus) { node.focus = opacity; view.dirty = true; }
          if (node.focus !== (target ? 1 : 0)) focusPending = true;
        }
        const desiredX = view.layout.x - view.cx + camera.x * view.layout.parallax, desiredY = view.layout.y - view.cy + camera.y * view.layout.parallax;
        // Hover parallax must not push a manually rotated orbit past the viewport edge.
        const x = Math.max(-view.bounds.left, Math.min(width - view.bounds.right, desiredX));
        const y = Math.max(-view.bounds.top, Math.min(height - view.bounds.bottom, desiredY));
        if (!held && (Math.abs(view.x - x) > .01 || Math.abs(view.y - y) > .01)) {
          // The background can move while one system is held. Rejoin it without a snap.
          const follow = activity.reducedMotion ? 1 : 1 - Math.exp(-elapsed / 55);
          view.x += (x - view.x) * follow; view.y += (y - view.y) * follow;
          view.group.style.transform = `translate3d(${view.x.toFixed(2)}px,${view.y.toFixed(2)}px,0)`;
          unsettled = true;
        }
        if (view.dirty || animate && drawMotion) {
          paintSystem(view, assets.textures, budget.economy || width < 650, activity.reducedMotion);
          view.dirty = false; drew = true;
        }
        if (animate || focusPending) unsettled = true;
      }
      const labelView = !dragging && views.get(hovered || focused);
      const labelNodeId = hovered ? hoveredNode : focusedNode;
      const labelNode = labelView && labelView.planets.get(labelNodeId);
      const nova = supernovaLinks.inspected();
      if (blackHoleHeld) {
        const hole = blackHolePlacement(width, height);
        annotation.update(blackHoleName, hole.x + 80 * hole.scale, hole.y + 51 * hole.scale,
          24 * hole.scale, width, height, [230, 186, 143]);
      } else if (nova) {
        annotation.update(supernovaName, nova.x, nova.y, nova.radius, width, height, [169, 199, 231]);
      } else if (labelView && labelNode && labelView.inView) {
        annotation.update(labelNode.planet.label, labelView.x+labelNode.body.x, labelView.y+labelNode.body.y,
          labelNode.body.radius, width, height, labelView.system.color, "above", labelNode.planet.application);
      } else if (labelView && !labelNodeId && labelView.inView) {
        annotation.update(labelView.system.name, labelView.x + labelView.cx, labelView.y + labelView.cy,
          labelView.coreRadius, width, height, labelView.system.color);
      } else annotation.hide();
      if (!ready && drew && width > 0 && height > 0) { ready = true; callbacks.onReady?.(); }
      if (drew && !maintenance) budget.sample(performance.now() - start);
      if (unsettled) scheduler.request();
      else lastTime = 0;
    });
  }
  const observer = new IntersectionObserver(entries => guarded(() => {
    for (const entry of entries) {
      const view = views.get((entry.target as HTMLElement).dataset.scene!);
      if (view && view.inView !== entry.isIntersecting) { view.inView = entry.isIntersecting; if (view.inView) view.dirty = true; }
    }
    requestDraw();
  }));
  const resizeObserver = new ResizeObserver(([entry]) => guarded(() => {
    if (entry) { pendingSize = { width: entry.contentRect.width, height: entry.contentRect.height }; requestDraw(); }
  }));
  resizeObserver.observe(root);
  const reset = (id?: string) => guarded(() => {
    if (!id) { aim.x = 0; aim.y = 0; }
    for (const view of views.values()) if (!id || view.system.id === id) {
      coasts.delete(view.system.id);
      orientations.set(view.system.id, { value: neutralOrientation(), smooth: !activity.reducedMotion && !activity.paused });
    }
    requestDraw();
  });
  const unbind = bindInteractions(root, {
    inspect(id, keyboard, nodeId = "") {
      if (keyboard ? focused === id && focusedNode === nodeId : hovered === id && hoveredNode === nodeId) return;
      if (keyboard) { focused = id; focusedNode = nodeId; } else { hovered = id; hoveredNode = nodeId; }
      requestDraw();
    },
    aim(x, y) { if (aim.x === x && aim.y === y) return; aim.x = x; aim.y = y; requestDraw(); },
    pick(x, y) {
      let result = "", depth = Infinity;
      for (const view of views.values()) {
        if (!view.inView || !view.system.planets.length) continue;
        const c = view.canvas.context, lx = x - view.x, ly = y - view.y;
        c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.lineWidth = 28;
        const hit = c.isPointInPath(view.footprint, lx, ly) || c.isPointInStroke(view.footprint, lx, ly); c.restore();
        if (hit && view.layout.depth < depth) { result = view.system.id; depth = view.layout.depth; }
      }
      return result;
    },
    current(preferred) {
      if (views.has(preferred)) return preferred;
      if (views.has(lastInteracted)) return lastInteracted;
      for (const view of views.values()) if (view.starSelected || view.nodes.some(node => node.selected)) return view.system.id;
      return views.keys().next().value ?? "";
    },
    orientation(id) {
      coasts.delete(id);
      const pending = orientations.get(id);
      // A fresh gesture interrupts reset at the visible pose, not its destination.
      if (pending?.smooth) orientations.delete(id);
      return { ...(pending && !pending.smooth ? pending.value : views.get(id)!.orientation) };
    },
    rotate(id, value) {
      const view = views.get(id); if (!view) return;
      coasts.delete(id);
      orientations.set(id, { value: normalizeOrientation(value), smooth: false });
      lastInteracted = id; requestDraw();
    },
    trackball(id) { const view = views.get(id)!; return { x: view.x + view.cx, y: view.y + view.cy, radius: Math.max(75, Math.min(240, view.system.radius * view.layout.scale * view.zoom)) }; },
    coast(id, delta, milliseconds) {
      if (activity.paused || activity.reducedMotion || !activity.active || milliseconds <= 0) return;
      const sign = delta.w < 0 ? -1 : 1;
      const speed = Math.min(.004, 2 * Math.acos(Math.min(1, Math.abs(delta.w))) / Math.max(8, milliseconds));
      if (speed > .0001) { coasts.set(id, { axis: { x: delta.x * sign, y: delta.y * sign, z: delta.z * sign, w: 0 }, speed, age: 0 }); requestDraw(); }
    },
    drag(value) { if (dragging === value) return; dragging = value; if (value) { aim.x = camera.x; aim.y = camera.y; } requestDraw(); }, reset,
    canMove: () => activity.active && !disposed && !failed,
    canAim: () => activity.active && !activity.paused && !activity.reducedMotion,
    requestFrame: () => requestDraw(),
    activate(button) {
      const view = views.get(button.closest<HTMLElement>("[data-scene]")?.dataset.scene ?? ""); if (!view) return;
      lastInteracted = view.system.id;
      if (button.dataset.system) { callbacks.selectScope({ kind: "business", business: view.system.id }); return; }
      const planet = view.planets.get(button.dataset.attentionNode ?? button.dataset.node ?? "")?.planet;
      if (!planet) return;
      if (planet.action.kind === "module" && callbacks.showModuleAccess) {
        callbacks.showModuleAccess(planet.action.moduleId, button);
        return;
      }
      if (!planet.available) return;
      if (button.dataset.attentionNode) {
        if (planet.action.kind === "project") callbacks.openProjectAttention?.(planet.action.projectId, button);
        return;
      }
      if (planet.action.kind === "external") callbacks.openExternal?.(planet.action.url);
      else if (planet.action.kind === "project") callbacks.selectScope({ kind: "project", projectId: planet.action.projectId }); else callbacks.openModule(planet.action.moduleId);
    },
  });
  return {
    update(next) { guarded(() => {
      const dataChanged = input.model !== next.model || input.entries !== next.entries;
      input = next;
      blackHoleName = next.model.blackHoleName || "黑洞"; supernovaName = next.model.supernovaName || "超新星";
      blackHoleAnchor.update(next.model.blackHoleUrl, blackHoleName);
      supernovaLinks.setDestination(next.model.supernovaUrl, supernovaName);
      if (!dataChanged) { for (const view of views.values()) updateSelection(view, next.scope); requestDraw(); return; }
      const systems = model.update(next), ids = new Set<string>(systems.map(system => system.id));
      assets.syncLogos(systems.flatMap(system => system.planets.flatMap(planet => planet.logoUrl ? [planet.logoUrl] : [])));
      for (const [id, view] of views) if (!ids.has(id)) {
        if (dragging === id) unbind.cancel();
        observer.unobserve(view.group); disposeSystemView(view); views.delete(id); shapes.delete(id); layoutDirty.delete(view); orientations.delete(id); coasts.delete(id);
      }
      for (const system of systems) {
        let view = views.get(system.id);
        if (!view) { view = createSystemView(system, effects); views.set(system.id, view); root.append(view.group); observer.observe(view.group); }
        updateSystemView(view, system, next.scope);
        const shape = system.planets.map(p => `${p.id}:${p.radius}:${p.size}`).sort().join("|");
        if (shape !== shapes.get(system.id)) { shapes.set(system.id, shape); layoutDirty.add(view); }
      }
      requestDraw();
    }); },
    setEffects(next) { guarded(() => {
      effects = next;
      for (const view of views.values()) if (view.effects.update(next)) view.dirty = true;
      requestDraw();
    }); },
    setActivity(next) {
      if (disposed || failed) return;
      const changed = activity.reducedMotion !== next.reducedMotion;
      activity = next;
      blackHoleAnchor.setActive(next.active);
      if (!next.active || next.paused || next.reducedMotion) coasts.clear();
      if (!next.active) { unbind.cancel(); supernovaLinks.release(); hovered = ""; focused = ""; hoveredNode = ""; focusedNode = ""; dragging = ""; annotation.hide(); stop(); return; }
      if (next.reducedMotion) { aim.x = 0; aim.y = 0; }
      if (next.reducedMotion || next.paused) for (const target of orientations.values()) target.smooth = false;
      lastTime = 0; requestDraw(changed);
    },
    reset,
    dispose() {
      if (disposed) return; disposed = true; scheduler.dispose(); unbind.dispose(); observer.disconnect(); resizeObserver.disconnect(); assets.dispose(); background.dispose(); distantSky.dispose(); supernovaLinks.dispose(); blackHoleAnchor.dispose(); blackHole.dispose();
      for (const view of views.values()) { try { disposeSystemView(view); } catch { view.group.remove(); } }
      views.clear(); shapes.clear(); layoutDirty.clear(); orientations.clear(); coasts.clear(); director.clear(); model.dispose(); annotation.dispose();
    },
  };
}
