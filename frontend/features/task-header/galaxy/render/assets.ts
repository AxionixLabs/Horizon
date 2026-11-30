import { createPhaseAtlas } from "./planet-lighting.js";
import { createLogoTextures } from "./logo-textures.js";

export const assetUrls = {
  background: new URL("../assets/galaxy-background-2560.webp", import.meta.url).href,
  background4k: new URL("../assets/galaxy-background-4096.webp", import.meta.url).href,
  backgroundUltra: new URL("../assets/galaxy-background-5600.webp", import.meta.url).href,
  backgroundPortrait: new URL("../assets/galaxy-background-portrait-720.webp", import.meta.url).href,
  backgroundPortraitRetina: new URL("../assets/galaxy-background-portrait-1440.webp", import.meta.url).href,
  verdant: new URL("../assets/verdant.webp", import.meta.url).href,
  mineral: new URL("../assets/mineral.webp", import.meta.url).href,
  verdantAtlas: new URL("../assets/verdant-atlas.webp", import.meta.url).href,
  mineralAtlas: new URL("../assets/mineral-atlas.webp", import.meta.url).href,
  planets: new URL("../assets/planet-atlas.webp", import.meta.url).href,
};
export interface Texture { image: HTMLImageElement; ready: boolean }
export function loadTextures(invalidate: () => void, invalidateLogo: (url: string) => void) {
  let disposed = false;
  const textures = Object.fromEntries((["verdantAtlas", "mineralAtlas", "planets"] as const).map(key => {
    const image = new Image(); image.src = assetUrls[key];
    return [key, { image, ready: false }];
  })) as Record<"verdantAtlas" | "mineralAtlas" | "planets", Texture>;
  for (const texture of Object.values(textures)) {
    void texture.image.decode().then(() => {
      if (!disposed) { texture.ready = true; invalidate(); }
    }).catch(() => { /* A missing texture keeps the colored sphere fallback. */ });
  }
  const phases = createPhaseAtlas();
  const logos = createLogoTextures(invalidateLogo);
  return { textures: { ...textures, phases, logos: logos.images }, syncLogos: logos.sync, dispose() {
    disposed = true;
    logos.dispose();
    for (const texture of Object.values(textures)) { texture.ready = false; texture.image.src = ""; }
    phases.width = 1; phases.height = 1;
  } };
}
export type Textures = ReturnType<typeof loadTextures>["textures"];
