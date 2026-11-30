import { makeLayer } from "./canvas.js";

export function createLogoContent(image: HTMLImageElement, canvas?: HTMLCanvasElement, resolution = 128) {
  const layer = makeLayer(128, 128, resolution / 128, canvas), c = layer.context;
  // Keep the complete source and its alpha; surrounding space stays transparent.
  const scale = 84 / Math.max(image.naturalWidth, image.naturalHeight);
  const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
  c.drawImage(image,64-width/2,64-height/2,width,height);
  return layer.image;
}
