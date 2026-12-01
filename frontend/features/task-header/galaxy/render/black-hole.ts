import { makeLayer } from "./canvas.js";
import { accretionPose, createAccretionDisk } from "./accretion-disk.js";
import { createTidalDebris } from "./tidal-debris.js";
import { createAccretionAtmosphere } from "./accretion-atmosphere.js";
import { accretionWeather } from "../effects/accretion-weather.js";
import { disruptionPhase, disruptionSize, type TidalDisruption } from "../effects/tidal-disruption.js";

const TAU = Math.PI * 2;
const WIDTH = 160, HEIGHT = 112;

/** The distant object never follows camera or project sorting, keeping its hit area still. */
export function blackHolePlacement(width: number, height: number) {
  const compact = width < 650, scale = compact ? .74 : 1;
  return { x: Math.max(8, Math.min(width - WIDTH * scale - 8, width * (compact ? .18 : .88) - WIDTH * scale / 2) - (compact ? 10 : 24)),
    y: Math.max(8, Math.min(height - HEIGHT * scale - 8, height * (compact ? .13 : .20) - HEIGHT * scale / 2)), scale };
}

export function createBlackHoleRenderer(seed = 713) {
  const layer = makeLayer(WIDTH, HEIGHT, 2), disk = createAccretionDisk(), lens = makeLayer(WIDTH, HEIGHT, 2);
  const atmosphere = createAccretionAtmosphere(seed);
  layer.image.className = "galaxy-black-hole-core";
  const debris = createTidalDebris();
  const c = lens.context;
  c.translate(80, 51);
  const halo = c.createRadialGradient(0, 0, 12, 0, 0, 41);
  halo.addColorStop(0, "#ffe5c500"); halo.addColorStop(.18, "#e6b57c12"); halo.addColorStop(.4, "#ce90691b"); halo.addColorStop(1, "#d8a37c00");
  c.fillStyle = halo; c.fillRect(-48, -48, 96, 96);
  c.save(); c.strokeStyle = "#ffe4b94d"; c.lineWidth = 2.2; c.shadowBlur = 5; c.shadowColor = "#f0c39999";
  c.beginPath(); c.ellipse(0, .5, 21, 19, 0, Math.PI + .12, TAU - .12); c.stroke(); c.restore();
  // The rear disk bends above and below the shadow. Multiple narrow fibers avoid a solid neon hoop.
  for (let i = 0; i < 22; i++) {
    const r = 17 + i * .27, fade = Math.sin((i + 1) / 24 * Math.PI);
    c.strokeStyle = i < 7 ? `rgba(255,239,214,${.38 * fade})` : `rgba(234,191,141,${.23 * fade})`;
    c.lineWidth = .65;
    c.beginPath(); c.ellipse(0, .5, r * 1.13, r, 0, Math.PI + .12, TAU - .12); c.stroke();
    c.globalAlpha = .36;
    c.beginPath(); c.ellipse(0, -.5, r * 1.06, r * .77, 0, .1, Math.PI - .1); c.stroke(); c.globalAlpha = 1;
  }
  const shadow = layer.context.createRadialGradient(0, 0, 12, 0, 0, 16.8);
  shadow.addColorStop(0, "#020508"); shadow.addColorStop(.84, "#020508"); shadow.addColorStop(1, "#02050800");
  c.strokeStyle = "#e9cba064"; c.lineWidth = .55; c.beginPath(); c.arc(0, 0, 15.3, Math.PI * 1.08, TAU * .97); c.stroke();
  const doppler = layer.context.createLinearGradient(-66, 0, 66, 0);
  doppler.addColorStop(0, "#01040880"); doppler.addColorStop(.4, "#01040836"); doppler.addColorStop(.7, "#01040800"); doppler.addColorStop(1, "#01040818");
  let lastTime = NaN, lastKey = "", priority = 1;
  return {
    canvas: layer.image,
    debrisCanvas: debris.canvas,
    render(time: number, reduced: boolean, event?: TidalDisruption, economy = false, subdued = false) {
      const phase = reduced ? 0 : time;
      const encounter = reduced ? undefined : event;
      const key = `${phase}/${reduced}/${economy}/${subdued}/${encounter ? `${encounter.seed}/${encounter.style}/${encounter.jetStyle}/${encounter.starScale}/${encounter.age}/${encounter.duration}` : "none"}`;
      if (key === lastKey) return false;
      lastKey = key;
      const delta = Number.isFinite(lastTime) ? Math.max(0, Math.min(.1, phase - lastTime)) : 0;
      priority += ((subdued ? .5 : 1) - priority) * (1 - Math.exp(-delta * 3));
      lastTime = phase;
      const pose = accretionPose(phase), weather = accretionWeather(phase, seed);
      const heat = encounter ? disruptionPhase(encounter).heat * disruptionSize(encounter.starScale).brightness * priority : 0;
      const drawDisk = () => {
        disk.draw(layer.context, phase, pose.inclination, weather);
        atmosphere.disk(layer.context, phase, pose.inclination, weather, heat, economy, priority);
      };
      debris.render(encounter, economy, priority, pose);
      const c = layer.context; c.clearRect(0, 0, WIDTH, HEIGHT);
      c.save(); c.translate(80, 51); c.rotate(pose.angle);
      atmosphere.halo(c, weather); atmosphere.corona(c, phase, weather, heat, economy, priority); drawDisk();
      c.save(); c.globalAlpha = 1 - weather.eclipse * .68;
      c.drawImage(lens.image, -80, -51, WIDTH, HEIGHT); c.restore();
      c.fillStyle = shadow; c.beginPath(); c.arc(0, 0, 16.8, 0, TAU); c.fill();
      // Clip the luminous lens outside the horizon, including a bright inward-falling hotspot.
      c.save(); c.beginPath(); c.rect(-80, -56, 160, 112); c.moveTo(16, 0); c.arc(0, 0, 16, 0, TAU, true); c.clip("evenodd");
      atmosphere.lens(c, phase, weather, heat, economy, priority); c.restore(); c.restore();
      // Only the near half is in front of the central shadow. The center itself stays dark.
      c.save(); c.translate(80, 51); c.rotate(pose.angle);
      c.beginPath(); c.rect(-70, 0, 140, 36); c.clip(); drawDisk();
      c.globalCompositeOperation = "source-atop"; c.fillStyle = doppler; c.fillRect(-68, 0, 136, 36);
      c.restore();
      if (heat > 0) {
        c.save(); c.translate(80, 51); c.rotate(pose.angle); c.globalCompositeOperation = "lighter";
        c.save(); c.beginPath(); c.rect(-70, 0, 140, 36); c.clip();
        c.globalAlpha = heat * .6; disk.draw(c, phase, pose.inclination, weather); c.restore();
        c.globalAlpha = heat * .48; c.strokeStyle = "#fff2d4"; c.lineWidth = .8;
        c.beginPath(); c.ellipse(0, 0, 18, 18, 0, Math.PI * 1.03, TAU); c.stroke(); c.restore();
      }
      return true;
    },
    dispose() { debris.dispose(); disk.dispose(); atmosphere.dispose(); for (const image of [layer.image, lens.image]) { image.width = 1; image.height = 1; } },
  };
}
