import { makeLayer } from "./canvas.js";
import { envelope, variation } from "../effects/variation.js";
import type { DistantEvent } from "../effects/distant-events.js";
import { vacuumPhase } from "../effects/vacuum-transition.js";
import { createVacuumRenderer } from "./vacuum-transition.js";
import { supernovaPhase, type SupernovaVisit } from "../effects/supernova.js";
import { createSupernovaRenderer } from "./supernova.js";

/** Normalized path remains the same after a viewport resize. */
export function distantPosition(event: DistantEvent) {
  if (event.kind === "vacuum") return vacuumPhase(event.age, event.duration, event.transition);
  if (event.kind === "supernova") return { x: event.design.x, y: event.design.y, opacity: supernovaPhase(event).opacity };
  const progress = Math.max(0, Math.min(1, event.age / event.duration));
  const reverse = variation(event.seed, 4) > .5;
  return {
    x: event.kind === "echo" ? .12 + variation(event.seed, 2) * .76 : reverse ? 1.08 - progress * 1.16 : -.08 + progress * 1.16,
    y: .12 + variation(event.seed, 3) * .66 + (event.kind === "echo" ? 0 : Math.sin(progress * Math.PI) * (.12 - variation(event.seed, 5) * .24)),
    opacity: envelope(event.age, event.duration, .16, .3),
  };
}

/** One bounded background canvas for the entire scene, never one per system. */
export function createDistantSky(root: HTMLElement) {
  const layer = makeLayer(1, 1, 1), orb = makeLayer(48, 48, 1), glow = makeLayer(64, 64, 1);
  const vacuum = createVacuumRenderer(layer.context);
  const supernova = createSupernovaRenderer(layer.context);
  layer.image.className = "galaxy-distant-events"; layer.image.setAttribute("aria-hidden", "true"); root.append(layer.image);
  const shade = orb.context.createRadialGradient(17, 14, 1, 24, 24, 22);
  shade.addColorStop(0, "#4a5862"); shade.addColorStop(.38, "#192732"); shade.addColorStop(1, "#060d15");
  orb.context.fillStyle = shade; orb.context.beginPath(); orb.context.arc(24, 24, 22, 0, Math.PI * 2); orb.context.fill();
  const halo = glow.context.createRadialGradient(32, 32, 0, 32, 32, 30);
  halo.addColorStop(0, "#e4edff"); halo.addColorStop(.08, "#9ebdd49a"); halo.addColorStop(.35, "#748caf2a"); halo.addColorStop(1, "#748caf00");
  glow.context.fillStyle = halo; glow.context.fillRect(0, 0, 64, 64);
  let width = 1, height = 1, last = "", disposed = false;
  let previousSeed = NaN, previousAge = 0, priority = 1;
  return {
    resize(w: number, h: number) {
      if (disposed || width === w && height === h) return;
      width = w; height = h; last = "";
      makeLayer(w, h, Math.min(1, 1280 / w, 720 / h), layer.image);
    },
    render(event: DistantEvent | undefined, economy: boolean, busy: boolean, remnants: readonly SupernovaVisit[] = []) {
      if (disposed) return false;
      const key = (event ? `${event.kind}:${event.seed}:${event.age}:${event.duration}` : "empty")
        + `:${economy}:${busy}/` + remnants.map(remnant => `${remnant.seed}:${remnant.age}:${remnant.retireAge}`).join("/");
      if (key === last) return false;
      last = key;
      const c = layer.context; c.clearRect(0, 0, width, height);
      const target = busy ? .25 : 1;
      supernova.retain([...(event?.kind === "supernova" ? [event.seed] : []), ...remnants.map(remnant => remnant.seed)]);
      for (const remnant of remnants) supernova.draw(remnant, width, height, economy, target);
      if (!event) { previousSeed = NaN; return true; }
      if (previousSeed !== event.seed || event.age < previousAge) priority = target;
      else {
        const delta = Math.max(0, Math.min(.1, event.age - previousAge));
        priority += (target - priority) * (1 - Math.exp(-delta * 3.5));
      }
      previousSeed = event.seed; previousAge = event.age;
      if (event.kind === "vacuum") { vacuum.draw(event, width, height, economy, priority); return true; }
      if (event.kind === "supernova") { supernova.draw(event, width, height, economy, target); return true; }
      const position = distantPosition(event), x = position.x * width, y = position.y * height;
      const alpha = position.opacity * priority;
      c.save();
      if (event.kind === "wanderer") {
        const radius = Math.min(width, height) * (.012 + variation(event.seed, 6) * .009);
        c.globalAlpha = alpha * .86; c.drawImage(orb.image, x - radius, y - radius, radius * 2, radius * 2);
        c.globalAlpha = alpha * .23; c.strokeStyle = "#becbd4"; c.lineWidth = .65;
        c.beginPath(); c.arc(x, y, radius * .88, 3.7, 5.2); c.stroke();
      } else {
        const progress = event.age / event.duration, size = 14 + Math.sin(Math.min(1, progress * 3) * Math.PI) * 14;
        c.globalAlpha = alpha * .7; c.drawImage(glow.image, x - size / 2, y - size / 2, size, size);
        // Different dust filaments light up in succession; no screen-wide flash or perfect shock ring.
        const count = economy ? 3 : 6, radius = Math.min(width, height) * .14;
        c.lineCap = "round";
        for (let band = 0; band < count; band++) {
          const age = progress - band * .07;
          if (age <= 0) continue;
          const r = radius * age, phase = variation(event.seed, band + 8) * Math.PI * 2;
          c.globalAlpha = alpha * Math.sin(Math.min(1, age) * Math.PI) * .20;
          c.strokeStyle = band % 2 ? "#b9b3ce" : "#9cb9cb"; c.lineWidth = 1 + band % 3;
          c.beginPath();
          for (let i = 0; i <= 20; i++) {
            const angle = phase + i / 20 * (1.5 + variation(event.seed, band + 19));
            const ripple = 1 + Math.sin(angle * 5 + phase) * .09 + Math.sin(angle * 9 - phase) * .04;
            const px = x + Math.cos(angle) * r * ripple, py = y + Math.sin(angle) * r * ripple * .72;
            if (i) c.lineTo(px, py); else c.moveTo(px, py);
          }
          c.stroke();
        }
      }
      c.restore(); return true;
    },
    dispose() {
      disposed = true; layer.image.remove();
      vacuum.dispose();
      supernova.dispose();
      for (const image of [layer.image, orb.image, glow.image]) { image.width = 1; image.height = 1; }
    },
  };
}
