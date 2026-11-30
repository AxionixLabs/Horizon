import { envelope, variation } from "./variation.js";
import type { GalaxyEffectDefinition } from "./types.js";

export function probePass(age: number, duration: number, seed: number) {
  const progress = Math.max(0, Math.min(1, age / duration));
  const direction = variation(seed, 0) > .5 ? 1 : -1;
  const angle = variation(seed, 1) * Math.PI * 2 + direction * (progress - .5) * 2.2;
  return { angle, radius: 1.85 + Math.abs(progress - .5) * .6, opacity: envelope(age, duration), glint: Math.max(0, 1 - Math.abs(progress - .58) / .09) ** 2 };
}

/** A decorative flyby with no label, hit area, task action or synthetic notification. */
export const probe: GalaxyEffectDefinition = {
  id: "passing-probe", layer: "foreground",
  create() {
    return { render(frame) {
      const event = frame.events?.find(event => event.kind === "probe");
      const body = event && frame.bodies.find(body => body.id === event.bodyId && body.pendingSignatureCount === 0);
      if (!event || !body || body.radius < 4 || frame.reducedMotion || frame.takeBudget(4) < 4) return;
      const pass = probePass(event.age, event.duration, event.seed), tilt = body.magneticTilt;
      const ox = Math.cos(pass.angle) * body.radius * pass.radius, oy = Math.sin(pass.angle) * body.radius * pass.radius * .72;
      const x = body.x + ox * Math.cos(tilt) - oy * Math.sin(tilt), y = body.y + ox * Math.sin(tilt) + oy * Math.cos(tilt);
      const depth = body.depth + Math.sin(pass.angle) * body.radius / Math.max(.1, frame.scale);
      const c = frame.context;
      c.beginPath(); c.rect(0, 0, frame.width, frame.height);
      for (const other of frame.bodies) if (other.depth > depth) { c.moveTo(other.x + other.radius, other.y); c.arc(other.x, other.y, other.radius, 0, Math.PI * 2); }
      if (depth < 0) { c.moveTo(frame.star.x + frame.star.radius, frame.star.y); c.arc(frame.star.x, frame.star.y, frame.star.radius, 0, Math.PI * 2); }
      c.clip("evenodd"); c.translate(x, y); c.rotate(pass.angle + tilt);
      const size = Math.min(2.1, Math.max(.8, body.radius * .065));
      c.globalAlpha = pass.opacity * .65; c.fillStyle = "#6e94b1";
      c.fillRect(-size * 2, -size * .65, size * 1.4, size * 1.3); c.fillRect(size * .6, -size * .65, size * 1.4, size * 1.3);
      c.fillStyle = "#c6c9bd"; c.fillRect(-size * .45, -size, size * .9, size * 2);
      c.globalAlpha = pass.opacity * pass.glint * .8; c.strokeStyle = "#f2ead6"; c.lineWidth = .65;
      c.beginPath(); c.moveTo(-size * 2.5, 0); c.lineTo(size * 2.5, 0); c.moveTo(0, -size * 1.5); c.lineTo(0, size * 1.5); c.stroke();
    } };
  },
};
