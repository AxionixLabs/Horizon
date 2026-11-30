import type { GalaxyEffectDefinition } from "./types.js";

/** Existing mineral debris, extracted as the first real effect plugin. */
export const orbitalDust: GalaxyEffectDefinition = {
  id: "orbital-dust", layer: "foreground",
  appliesTo: systemId => systemId === "productivity",
  create() {
    return { render(frame) {
      const c = frame.context;
      c.fillStyle = "#b7a57b";
      for (const body of frame.bodies) {
        if (body.material !== "mineral") continue;
        const count = frame.takeBudget(frame.quality === "economy" ? 3 : 5);
        for (let i = 0; i < count; i++) {
          const angle = 1.5 + i * .56 + (frame.reducedMotion ? 0 : frame.time * .12);
          const distance = body.radius * (1.18 + i % 2 * .22), size = (.65 + i % 2 * .25) * frame.scale;
          c.fillRect(body.x + Math.cos(angle) * distance, body.y + Math.sin(angle) * distance * .65, size, size);
        }
      }
    } };
  },
};
