import type { AccretionWeather } from "../effects/accretion-weather.js";
import { variation } from "../effects/variation.js";
import { makeLayer } from "./canvas.js";

const TAU = Math.PI * 2;

/** Cached darkness and gas; only bounded curves and sprite transforms change each frame. */
export function createAccretionAtmosphere(seed: number) {
  const shadow = makeLayer(160, 112, 2), ember = makeLayer(64, 64, 1), cold = makeLayer(64, 64, 1);
  const s = shadow.context;
  s.translate(80, 51); s.scale(1, .7);
  const voidGradient = s.createRadialGradient(0, 0, 19, 0, 0, 76);
  voidGradient.addColorStop(0, "#010207e6"); voidGradient.addColorStop(.42, "#010207ab");
  voidGradient.addColorStop(.74, "#02050b38"); voidGradient.addColorStop(1, "#02050b00");
  s.fillStyle = voidGradient; s.fillRect(-80, -80, 160, 160);
  for (const [layer, warm] of [[ember, true], [cold, false]] as const) {
    const c = layer.context, light = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, warm ? "#fff3d9" : "#e6f7ff");
    light.addColorStop(.08, warm ? "#ffcf9cde" : "#bce2fce0");
    light.addColorStop(.26, warm ? "#e96b3287" : "#4c8daf72");
    light.addColorStop(.6, warm ? "#b02c1820" : "#22497120");
    light.addColorStop(1, "#00000000"); c.fillStyle = light; c.fillRect(0, 0, 64, 64);
  }
  const lanes = Array.from({ length: 16 }, (_, i) => ({
    angle: variation(seed, i + 300) * TAU, radius: 25 + variation(seed, i + 400) * 35,
    speed: .18 + variation(seed, i + 500) * .22, offset: variation(seed, i + 600) * TAU,
  }));
  return {
    halo(c: CanvasRenderingContext2D, weather: AccretionWeather) {
      c.save(); c.globalAlpha = .65 + weather.eclipse * .35;
      c.drawImage(shadow.image, -80, -51, 160, 112); c.restore();
    },
    corona(c: CanvasRenderingContext2D, time: number, weather: AccretionWeather, heat: number, economy: boolean, priority: number) {
      c.save(); c.globalCompositeOperation = "lighter";
      const strength = Math.min(1, weather.flare * .8 + weather.shear * .5 + heat * .45);
      for (let i = 0; i < (economy ? 3 : 6); i++) {
        const lane = lanes[i * 2]!;
        const angle = lane.angle + weather.bearing * .7;
        const curl = .8 + weather.shear * 1.7 + Math.sin(time * .37 + lane.offset) * .4;
        c.strokeStyle = i % 3 === 0 ? "#91c9e9" : i % 2 ? "#ed5f35" : "#f5b177";
        c.lineWidth = i % 2 ? .65 : .4;
        c.globalAlpha = strength * (.22 + weather.turbulence * .18) * priority;
        c.beginPath();
        for (let p = 0; p <= 18; p++) {
          const u = p / 18, r = 20 + Math.sin(u * Math.PI) * (18 + strength * 16);
          const a = angle + u * curl;
          const x = Math.cos(a) * r, y = Math.sin(a) * r * (.55 + weather.shear * .16);
          if (p) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.stroke();
      }
      c.restore();
    },
    disk(c: CanvasRenderingContext2D, time: number, inclination: number, weather: AccretionWeather, heat: number, economy: boolean, priority: number) {
      c.save(); c.scale(1, inclination);
      // Uneven absorbing lanes move inward against the bright, differentially rotating fibers.
      const count = economy ? 8 : lanes.length;
      c.strokeStyle = "#08050a"; c.globalAlpha = (.14 + weather.eclipse * .48 + weather.turbulence * .1) * priority;
      c.lineWidth = .7 + weather.shear * 1.2; c.beginPath();
      for (let i = 0; i < count; i++) {
        const lane = lanes[i]!;
        const angle = lane.angle + time * lane.speed + weather.twist;
        for (let p = 0; p <= 12; p++) {
          const u = p / 12, a = angle + u * (1.05 + weather.shear * .6);
          const radius = lane.radius - u * (6 + weather.turbulence * 6);
          const x = Math.cos(a) * radius, y = Math.sin(a) * radius;
          if (p) c.lineTo(x, y); else c.moveTo(x, y);
        }
      }
      c.stroke();
      c.globalCompositeOperation = "lighter";
      for (let i = 0; i < (economy ? 3 : 5); i++) {
        const lane = lanes[i * 3]!, a = lane.angle + time * (.45 + i * .17) + weather.twist;
        const radius = 22 + i * 6 + Math.sin(time * .31 + lane.offset) * 3;
        const x = Math.cos(a) * radius, y = Math.sin(a) * radius;
        const flare = (.24 + weather.flare * .7 + heat * .45) * (.65 + .35 * Math.sin(time * .73 + lane.offset) ** 2);
        c.globalAlpha = Math.min(1, flare) * priority;
        c.save(); c.translate(x, y); c.rotate(a + Math.PI / 2);
        c.drawImage(i % 3 === 0 ? cold.image : ember.image, -16, -7, 32, 14); c.restore();
      }
      c.restore();
    },
    lens(c: CanvasRenderingContext2D, time: number, weather: AccretionWeather, heat: number, economy: boolean, priority: number) {
      c.save(); c.globalCompositeOperation = "lighter";
      // Broken, bent light forms a changing crown around the opaque event horizon.
      const count = economy ? 5 : 9;
      for (let i = 0; i < count; i++) {
        const lane = lanes[i]!;
        const a = weather.bearing + lane.angle + time * .07;
        const radius = 17.5 + i * .8;
        const stretch = 1 + weather.shear * .15 * Math.sin(a);
        const breathing = .55 + .45 * Math.sin(time * .55 + lane.offset) ** 2;
        c.globalAlpha = Math.min(.7, (.13 + weather.flare * .26 + heat * .32) * breathing * priority);
        c.lineWidth = i % 3 === 0 ? .85 : .45;
        c.strokeStyle = i % 4 === 0 ? "#c2e6ff" : i % 2 ? "#e88a54" : "#ffdda6";
        c.beginPath(); c.ellipse(0, 0, radius * stretch, radius * .91, 0, a, a + .55 + weather.shear * .7); c.stroke();
      }
      const a = weather.bearing * 1.4;
      c.globalAlpha = (.2 + weather.flare * .45 + heat * .22) * priority;
      c.drawImage(ember.image, Math.cos(a) * 19 - 12, Math.sin(a) * 18 - 12, 24, 24);
      c.restore();
    },
    dispose() { for (const layer of [shadow, ember, cold]) layer.image.width = layer.image.height = 1; },
  };
}
