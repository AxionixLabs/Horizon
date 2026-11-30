import type { Texture } from "./assets.js";

/** Decode once per distinct resource; replacement/removal cannot revive a stale image. */
export function createLogoTextures(invalidate: (url: string) => void) {
  const images = new Map<string, Texture>();
  let disposed = false;
  const release = (texture: Texture) => {
    texture.ready = false; texture.image.src = "";
  };
  return {
    images,
    sync(urls: Iterable<string>) {
      if (disposed) return;
      const live = new Set([...urls].filter(Boolean));
      for (const [url, texture] of images) if (!live.has(url)) { images.delete(url); release(texture); }
      for (const url of live) if (!images.has(url)) {
        const image = new Image(), texture = { image, ready: false };
        images.set(url, texture); image.decoding = "async"; image.src = url;
        void image.decode().then(() => {
          if (disposed || images.get(url) !== texture) return;
          texture.ready = image.naturalWidth > 0 && image.naturalHeight > 0;
          if (texture.ready) invalidate(url);
        }).catch(() => { /* A damaged resource retains the sphere fallback; no retry loop. */ });
      }
    },
    dispose() { disposed = true; for (const texture of images.values()) release(texture); images.clear(); },
  };
}
