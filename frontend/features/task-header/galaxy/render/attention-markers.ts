import type { Planet } from "../model/types.js";

/** Semantic motion shares the system clock, without extra RAFs or layout reads. */
export function paintAttention(c: CanvasRenderingContext2D, planet: Pick<Planet, "angle" | "blockedCount" | "pausedCount" | "readyCount">, x: number, y: number, radius: number, time: number, reduced: boolean) {
  if (!planet.blockedCount && !planet.pausedCount && !planet.readyCount) return;
  const r = radius + 7, phase = reduced ? 0 : time + planet.angle;
  c.save(); c.translate(x, y); c.lineCap = "round"; c.lineWidth = 1.4;
  if (planet.blockedCount) {
    // The traveler reaches the broken circuit and returns, never crossing it.
    c.strokeStyle = "#ef9186";
    c.beginPath(); c.arc(0, 0, r, 2.1, 4.05); c.stroke();
    const angle = 2.1 + (reduced ? 1.7 : (1 - Math.cos(phase * 1.35)) * .93);
    c.fillStyle = "#ffc7bd"; c.beginPath(); c.arc(Math.cos(angle) * r, Math.sin(angle) * r, 2, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.moveTo(Math.cos(4.3) * (r - 3), Math.sin(4.3) * (r - 3)); c.lineTo(Math.cos(4.3) * (r + 3), Math.sin(4.3) * (r + 3)); c.stroke();
  }
  if (planet.pausedCount) {
    // Holding beacons alternate gently; the planet itself keeps orbiting.
    c.strokeStyle = "#e9bf75"; c.lineWidth = 2;
    for (let i = 0; i < 2; i++) {
      c.globalAlpha = reduced ? 1 : .75 + .25 * Math.sin(phase * 1.3 + i * Math.PI);
      c.beginPath(); c.moveTo(-2.5 + i * 5, r - 1); c.lineTo(-2.5 + i * 5, r + 5); c.stroke();
    }
    c.globalAlpha = 1;
  }
  if (planet.readyCount) {
    // A local wind signal stays visible between the larger stellar-wind events.
    c.strokeStyle = "#9de1cb"; c.lineWidth = 1.3;
    for (let i = 0; i < 2; i++) {
      const travel = reduced ? i * 4 : ((phase * 5 + i * 4) % 8);
      c.globalAlpha = reduced ? .85 : .35 + .65 * Math.sin(travel / 8 * Math.PI);
      c.beginPath(); c.moveTo(r + travel - 2, -3); c.lineTo(r + travel + 1, 0); c.lineTo(r + travel - 2, 3); c.stroke();
    }
  }
  c.restore();
}
