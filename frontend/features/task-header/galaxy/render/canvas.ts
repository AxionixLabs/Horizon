export interface CanvasLayer { image: HTMLCanvasElement; context: CanvasRenderingContext2D }
export function makeLayer(width: number, height: number, scale: number, image = document.createElement("canvas")): CanvasLayer {
  image.width = Math.ceil(width * scale); image.height = Math.ceil(height * scale);
  const context = image.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  return { image, context };
}
