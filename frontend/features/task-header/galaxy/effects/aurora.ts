import { AURORA_FRAMES, AURORA_SIZE, createAuroraAtlas } from "./aurora-atlas.js";
import { sampleStorm, auroraEnvelope } from "./storm-timeline.js";
import { streamEnergy, stormProfile } from "./storm-profile.js";
import type { GalaxyEffectDefinition } from "./types.js";

export const planetaryAurora: GalaxyEffectDefinition = {
  id: "pending-signature-aurora", layer: "foreground",
  create(id, seed) {
    const profile = stormProfile(id), atlas = createAuroraAtlas(seed, profile);
    return {
      render(frame) {
        const timeline = sampleStorm(frame), index = timeline.index;
        if (index < 0) return;
        const body = frame.bodies[index]!, envelope = auroraEnvelope(timeline.age,timeline.duration);
        if (envelope <= .005) return;
        const count = frame.takeBudget(frame.reducedMotion || frame.quality === "economy" ? 1 : 2);
        if (!count) return;
        const energy = frame.reducedMotion ? .7 : streamEnergy((timeline.age-1)*profile.tempo,timeline.seed+seed,3);
        const c = frame.context, phase = frame.reducedMotion ? 0 : (frame.time * (1.4+profile.tempo) % AURORA_FRAMES + AURORA_FRAMES) % AURORA_FRAMES;
        const current = Math.floor(phase), mix = count === 1 ? 0 : phase - current;
        const opacity = envelope * (.48+energy*.52) * Math.min(1, .82 + Math.log2(body.pendingSignatureCount + 1) * .12);
        // Foreground planets and the star still occlude a far-side aurora.
        if (body.depth < 0) {
          c.beginPath(); c.rect(0, 0, frame.width, frame.height);
          c.moveTo(frame.star.x + frame.star.radius, frame.star.y); c.arc(frame.star.x, frame.star.y, frame.star.radius, 0, Math.PI * 2); c.clip("evenodd");
        }
        for (const other of frame.bodies) if (other !== body && other.depth > body.depth && Math.hypot(other.x - body.x, other.y - body.y) < body.radius * 2 + other.radius) {
          c.beginPath(); c.rect(0, 0, frame.width, frame.height);
          c.moveTo(other.x + other.radius, other.y); c.arc(other.x, other.y, other.radius, 0, Math.PI * 2); c.clip("evenodd");
        }
        c.translate(body.x, body.y); c.rotate(body.magneticTilt);
        const size = body.radius * 4, height = size*(.88+energy*.12);
        c.globalAlpha = opacity * (1 - mix);
        c.drawImage(atlas, current * AURORA_SIZE, 0, AURORA_SIZE, AURORA_SIZE, -size / 2, -height / 2, size, height);
        if (mix) {
          c.globalAlpha = opacity * mix;
          c.drawImage(atlas, (current + 1) % AURORA_FRAMES * AURORA_SIZE, 0, AURORA_SIZE, AURORA_SIZE, -size / 2, -height / 2, size, height);
        }
      },
      dispose() { atlas.width = 1; atlas.height = 1; },
    };
  },
};
