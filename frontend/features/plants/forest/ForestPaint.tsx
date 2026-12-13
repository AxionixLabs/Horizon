import { useEffect, useState } from "react";
import { FOREST_VIEW } from "./composition.js";
import type { ForestEnvironment } from "./environment.js";
import { PAINT_LAYERS, PAINT_SIZE, paintMaterial, type PaintLayer } from "./paint-material.js";

const urls: Record<PaintLayer,string> = {
  distant: new URL("./paint/distant.png", import.meta.url).href,
  woodland: new URL("./paint/woodland.png", import.meta.url).href,
  understory: new URL("./paint/understory.png", import.meta.url).href,
};
type PaintStatus = "loading" | "ready" | "failed";

/** 一次解码全部素材；失败/超时整体保留原矢量构图。只在森林挂载时读取。 */
export function useForestPaint() {
  const [status, setStatus] = useState<PaintStatus>("loading");
  useEffect(() => {
    let disposed = false, settled = false;
    const images = PAINT_LAYERS.map(layer => {
      const image = new Image();
      image.src = urls[layer];
      return image;
    });
    const finish = (next: PaintStatus) => {
      if (disposed || settled) return;
      settled = true;
      clearTimeout(timer);
      if (next === "failed") for (const image of images) image.removeAttribute("src");
      setStatus(next);
    };
    const timer = setTimeout(() => finish("failed"), 8000);
    void Promise.all(images.map(async image => {
      await image.decode();
      if (image.naturalWidth !== PAINT_SIZE.width || image.naturalHeight !== PAINT_SIZE.height)
        throw new Error("森林素材尺寸不匹配");
    })).then(() => finish("ready"), () => finish("failed"));
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (!settled) for (const image of images) image.removeAttribute("src");
    };
  }, []);
  return { status, fail: () => setStatus("failed") };
}
export function ForestPaintLayer({ layer, environment, onError }: { layer: PaintLayer; environment: ForestEnvironment; onError: () => void }) {
  const material = paintMaterial(environment, layer);
  return <image className="plant-forest-paint" data-paint-layer={layer} href={urls[layer]}
    width={FOREST_VIEW.width} height={FOREST_VIEW.height} preserveAspectRatio="none"
    opacity={material.opacity} style={{ filter: material.filter }} onError={onError}/>;
}
