import { usePaintResources } from "./use-paint-resources.js";
import { FOREST_VIEW } from "./composition.js";
import type { ForestEnvironment } from "./environment.js";
import { PAINT_LAYERS, PAINT_SIZE, paintMaterial, type PaintLayer } from "./paint-material.js";

const urls: Record<PaintLayer,string> = {
  distant: new URL("./paint/distant.png", import.meta.url).href,
  woodland: new URL("./paint/woodland.png", import.meta.url).href,
  understory: new URL("./paint/understory.png", import.meta.url).href,
};
const resources=PAINT_LAYERS.map(layer=>({url:urls[layer],...PAINT_SIZE}));
export function useForestPaint(){return usePaintResources(resources);}
export function ForestPaintLayer({ layer, environment, onError }: { layer: PaintLayer; environment: ForestEnvironment; onError: () => void }) {
  const material = paintMaterial(environment, layer);
  return <image className="plant-forest-paint" data-paint-layer={layer} href={urls[layer]}
    width={FOREST_VIEW.width} height={FOREST_VIEW.height} preserveAspectRatio="none"
    opacity={material.opacity} style={{ filter: material.filter }} onError={onError}/>;
}
