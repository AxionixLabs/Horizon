import { vacuumPhase } from "../effects/vacuum-transition.js";
import { variation } from "../effects/variation.js";
import type { DistantEvent } from "../effects/distant-events.js";
import { makeLayer } from "./canvas.js";

const PALETTES = [
  { edge: "#a4ddd9", wake: "#538aa4", tint: "#28798b" },
  { edge: "#d3c8ed", wake: "#7c87b3", tint: "#65528c" },
  { edge: "#e3d2b1", wake: "#b38f86", tint: "#94644e" },
  { edge: "#b3d4ed", wake: "#719abb", tint: "#346786" },
] as const;

const DIRECTIONS = Array.from({ length: 128 }, (_, i) => {
  const angle = i / 128 * Math.PI * 2;
  return { angle, x: Math.cos(angle), y: Math.sin(angle) };
});

/** Background-only phase fronts: bounded paths, no filters, pixel loops or extra clocks. */
export function createVacuumRenderer(c: CanvasRenderingContext2D) {
  const tint = makeLayer(256, 256, 1);
  const shape = new Float64Array(256), contour = new Float64Array(256);
  let seed = NaN, paletteIndex = -1;
  let motes: { x: number; y: number; radius: number; phase: number }[] = [];
  const trace = (radius: number, offset: number, points: number, aspect: number) => {
    const stride = 128 / points;
    for (let i = 0; i < points; i++) {
      const direction = DIRECTIONS[i * stride]!;
      contour[i * 2] = shape[i * 2]! * radius + direction.x * offset;
      contour[i * 2 + 1] = (shape[i * 2 + 1]! * radius + direction.y * offset) * aspect;
    }
    // Midpoint splines keep the closed seam and economy-mode edges tangent-continuous.
    c.beginPath();
    c.moveTo((contour[(points - 1) * 2]! + contour[0]!) / 2, (contour[(points - 1) * 2 + 1]! + contour[1]!) / 2);
    for (let i = 0; i < points; i++) {
      const next = (i + 1) % points;
      const x = contour[i * 2]!, y = contour[i * 2 + 1]!;
      c.quadraticCurveTo(x, y, (x + contour[next * 2]!) / 2, (y + contour[next * 2 + 1]!) / 2);
    }
    c.closePath();
  };
  return {
    draw(event: Extract<DistantEvent, { kind: "vacuum" }>, width: number, height: number, economy: boolean, priority: number) {
      const design = event.transition, phase = vacuumPhase(event.age, event.duration, design);
      const opacity = phase.opacity * priority;
      if (opacity <= 0) return;
      const palette = PALETTES[design.palette % PALETTES.length]!;
      if (seed !== event.seed || paletteIndex !== design.palette) {
        seed = event.seed; paletteIndex = design.palette;
        const fill = tint.context.createRadialGradient(128, 128, 0, 128, 128, 128);
        fill.addColorStop(0, "#02091000"); fill.addColorStop(.6, "#02091032");
        fill.addColorStop(.83, `${palette.tint}23`); fill.addColorStop(.9, `${palette.wake}12`); fill.addColorStop(1, `${palette.wake}00`);
        tint.context.clearRect(0, 0, 256, 256); tint.context.fillStyle = fill; tint.context.fillRect(0, 0, 256, 256);
        motes = Array.from({ length: 44 }, (_, i) => ({ x: variation(seed, 110 + i) * 2 - 1,
          y: variation(seed, 160 + i) * 2 - 1, radius: .5 + variation(seed, 210 + i) * .8, phase: variation(seed, 260 + i) * Math.PI * 2 }));
      }
      const diagonal = Math.hypot(width, height), radius = phase.radius * diagonal;
      const x = phase.x * width, y = phase.y * height, angle = design.angle + Math.sin(phase.progress * Math.PI) * design.drift;
      const points = economy ? 64 : 128;
      // Sample the deformation once; every front and rim reuses the same geometry.
      for (let i = 0; i < points; i++) {
        const direction = DIRECTIONS[i * (128 / points)]!, a = direction.angle;
        const bend = 1 + design.ripple * Math.sin(a * 3 + design.phase + phase.progress * 2)
          + design.ripple * .4 * Math.sin(a * 7 - design.phase - phase.progress * 3);
        shape[i * 2] = direction.x * bend; shape[i * 2 + 1] = direction.y * bend;
      }
      c.save(); c.translate(x, y); c.rotate(angle);
      c.save(); c.scale(1, design.aspect); c.globalAlpha = opacity;
      c.drawImage(tint.image, -radius * 1.12, -radius * 1.12, radius * 2.24, radius * 2.24); c.restore();
      const fronts = design.style === "fold" ? 3 : design.style === "shear" ? 2 : 1;
      for (let front = fronts - 1; front >= 0; front--) {
        const r = radius * (1 - front * .11), strength = opacity / (1 + front * 1.7);
        trace(r, 0, points, design.aspect);
        c.strokeStyle = palette.wake; c.globalAlpha = strength * .07; c.lineWidth = economy ? 7 : 12; c.stroke();
        c.strokeStyle = palette.edge; c.globalAlpha = strength * .38; c.lineWidth = 1.15; c.stroke();
        trace(r, -3.5, points, design.aspect); c.strokeStyle = "#030b13"; c.globalAlpha = strength * .36; c.lineWidth = 2; c.stroke();
        trace(r, 2, points, design.aspect); c.strokeStyle = palette.wake; c.globalAlpha = strength * .22; c.lineWidth = .75; c.stroke();
      }
      // Stars brighten and deflect only as the boundary passes, then return gently.
      const count = economy ? 22 : motes.length;
      for (let i = 0; i < count; i++) {
        const mote = motes[i]!, px = mote.x * diagonal * .75, py = mote.y * diagonal * .75 * design.aspect;
        const distance = Math.hypot(px, py / design.aspect), edge = Math.max(0, 1 - Math.abs(distance - radius) / (diagonal * .065));
        if (!edge) continue;
        const sway = Math.sin(edge * Math.PI) * 5;
        c.globalAlpha = opacity * edge * .58; c.fillStyle = palette.edge;
        c.beginPath(); c.arc(px + Math.cos(mote.phase) * sway, py + Math.sin(mote.phase) * sway, mote.radius, 0, Math.PI * 2); c.fill();
      }
      c.restore();
    },
    dispose() { tint.image.width = tint.image.height = 1; motes = []; seed = NaN; },
  };
}
