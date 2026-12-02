import { makeLayer } from "./canvas.js";
import { PHASE_SIZE, phaseIndex } from "./planet-lighting.js";
import type { Textures } from "./assets.js";
import type { Planet } from "../model/types.js";
import { createLogoContent } from "./logo-planet.js";

export const TEXTURE_LIGHT_ANGLE = Math.atan2(-.4, -.35);
export function createPlanetSprite() {
  return { ...makeLayer(64, 64, 2), phase: -1, spin: -1, texture: -1, logoKey: "", material: undefined as Planet["material"],
    color: "", resolution: 128, content: makeLayer(128,128,1).image, source: null as HTMLImageElement | null };
}
export type PlanetSprite = ReturnType<typeof createPlanetSprite>;
export function logoPlanetSprite(sprite: PlanetSprite, planet: Planet, source: HTMLImageElement) {
  const key = planet.logoUrl ?? "";
  if(sprite.logoKey!==key || sprite.source!==source) {
    createLogoContent(source,sprite.content,sprite.resolution);
    sprite.logoKey=key;sprite.source=source;sprite.phase=-1;sprite.spin=-1;
  }
  return sprite.content;
}

/** Fixed 64 KiB cache per body: a changing orbit does not require shading every frame. */
export function planetSprite(sprite: PlanetSprite, planet: Planet, textures: Textures, time: number, lightZ: number) {
  const texture = planet.material ? textures[planet.material === "verdant" ? "verdantAtlas" : planet.material === "barren" ? "barrenAtlas" : "mineralAtlas"] : textures.planets;
  const source = texture.ready ? texture.image : null;
  const phase = phaseIndex(lightZ), frames = planet.material ? 56 : 24;
  const rotation = time / planet.spinPeriod + (planet.material ? 0 : planet.angle / (Math.PI * 2));
  const spin = Math.floor(((rotation % 1 + 1) % 1) * frames);
  if (sprite.phase === phase && sprite.spin === spin && sprite.texture === planet.texture && sprite.material === planet.material && sprite.color === planet.color && sprite.source === source) return sprite.image;
  sprite.phase = phase; sprite.spin = spin; sprite.texture = planet.texture; sprite.material = planet.material; sprite.color = planet.color; sprite.source = source;
  const c = sprite.context;
  sprite.logoKey = ""; c.setTransform(sprite.resolution / 64,0,0,sprite.resolution / 64,0,0);
  c.clearRect(0, 0, 64, 64); c.save(); c.translate(32, 32);
  if (source && planet.material) {
    const size = 28 / .92;
    c.drawImage(source, spin % 8 * 128, Math.floor(spin / 8) * 128, 128, 128, -size, -size, size * 2, size * 2);
  } else if (source) {
    c.drawImage(source, spin * 64, planet.texture * 64, 64, 64, -32, -32, 64, 64);
  } else { c.fillStyle = planet.color; c.beginPath(); c.arc(0, 0, 28, 0, Math.PI * 2); c.fill(); }
  if (!planet.material && source) {
    c.save(); c.beginPath(); c.arc(0,0,28,0,Math.PI*2); c.clip(); c.globalCompositeOperation = "color";
    c.fillStyle = planet.color; c.fillRect(-28,-28,56,56); c.restore();
  }
  if (planet.appearance && !planet.material) {
    c.save(); c.beginPath(); c.arc(0, 0, 28, 0, Math.PI * 2); c.clip();
    const tone = c.createLinearGradient(-20, -20, 24, 24);
    tone.addColorStop(0, planet.appearance.light); tone.addColorStop(1, planet.appearance.dark);
    c.globalAlpha = .22; c.fillStyle = tone; c.fillRect(-28, -28, 56, 56); c.restore();
  }
  c.rotate(TEXTURE_LIGHT_ANGLE); c.globalCompositeOperation = "source-atop";
  c.drawImage(textures.phases, phase * PHASE_SIZE, 0, PHASE_SIZE, PHASE_SIZE, -28, -28, 56, 56);
  c.restore();
  if(planet.appearance) {
    c.save();c.strokeStyle=`rgba(${planet.appearance.atmosphere.join(",")},${planet.appearance.rim*.55})`;c.lineWidth=.7;
    c.beginPath();c.arc(32,32,28,-2.7,.5);c.stroke();c.restore();
  }
  return sprite.image;
}

export function disposePlanetSprite(sprite: PlanetSprite) {
  sprite.source = null; sprite.image.width = 1; sprite.image.height = 1; sprite.content.width = 1; sprite.content.height = 1;
}

export function resizePlanetSprite(sprite: PlanetSprite, resolution: number) {
  if (sprite.resolution === resolution) return;
  sprite.resolution = resolution;
  makeLayer(64,64,resolution/64,sprite.image);
  sprite.logoKey = ""; sprite.phase = -1; sprite.spin = -1;
}
