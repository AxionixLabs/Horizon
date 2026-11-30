import { makeLayer } from "../render/canvas.js";
import type { StormProfile } from "./storm-profile.js";

export const AURORA_SIZE = 128;
export const AURORA_FRAMES = 16;

/** Polar curtains cached once; no per-frame gradient, blur, texture or particle allocation. */
export function createAuroraAtlas(seed: number, profile: StormProfile) {
  const { image, context: c } = makeLayer(AURORA_SIZE * AURORA_FRAMES, AURORA_SIZE, 1);
  for (let frame = 0; frame < AURORA_FRAMES; frame++) {
    c.save(); c.translate(frame * AURORA_SIZE + 64, 64);
    const phase = frame / AURORA_FRAMES * Math.PI * 2;
    for (const pole of [-1, 1]) {
      c.save(); c.scale(1, pole);
      // Two oval auroral zones, tilted with the planet's magnetic axis.
      for (let i = 0; i < 44; i++) {
        if (profile.breaks && (i + seed + (pole === 1 ? 2 : 0)) % profile.breaks < 2) continue;
        const a = Math.PI * (.08 + i / 43 * .84), x = Math.cos(a) * 25, y = 22 + Math.sin(a) * 7;
        const wave = (Math.sin(a * (profile.kind === "braid" ? 5 : 7) + phase + seed % 11) + Math.sin(a * 13 - phase + pole * .7)) * .5;
        const height = (profile.curtainHeight + wave * 5) * Math.sin(a) * (pole === 1 ? 1 : .75), endX = x * (1.14 + wave * .09), endY = y + height;
        const ribbon = c.createLinearGradient(x, y, endX, endY);
        ribbon.addColorStop(0, `rgba(${profile.aurora[0].join(",")},.95)`); ribbon.addColorStop(.35, `rgba(${profile.aurora[1].join(",")},.78)`);
        ribbon.addColorStop(.72, `rgba(${profile.aurora[2].join(",")},.4)`); ribbon.addColorStop(1, `rgba(${profile.aurora[2].join(",")},0)`);
        c.globalAlpha = .55 + .45 * (wave + 1) / 2;
        c.strokeStyle = ribbon; c.lineWidth = profile.curtainWidth*(.7+(wave+1)*.3); c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x * 1.1, y + height * .4, endX, endY); c.stroke();
      }
      c.globalAlpha = 1;
      for (const [width, opacity] of [[7, .055], [3.5, .14], [1, .85]]) {
        c.strokeStyle = `rgba(${profile.aurora[1].join(",")},${opacity})`; c.lineWidth = width!;
        c.beginPath(); c.ellipse(0, 22, 25, 7, 0, profile.breaks ? .15 : 0, profile.breaks ? Math.PI*.85 : Math.PI); c.stroke();
      }
      c.restore();
    }
    c.restore();
  }
  return image;
}
