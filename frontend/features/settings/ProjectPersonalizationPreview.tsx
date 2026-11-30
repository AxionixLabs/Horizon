import { useEffect, useRef, useState } from "react";
import type { ProjectPlanetConfiguration } from "../../../src/release-testing/project-planet.js";
import { createPlanetRings, disposePlanetRings } from "../task-header/galaxy/render/planet-rings.js";

/** A static, bounded preview: redraw only when the draft or image changes. */
export function ProjectPersonalizationPreview({ config, logo }: { config: ProjectPlanetConfiguration; logo?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), [image, setImage] = useState<HTMLImageElement>();
  useEffect(() => {
    let active = true; setImage(undefined);
    if (logo) { const next = new Image(); next.src = logo; void next.decode().then(() => { if (active) setImage(next); }).catch(() => {}); }
    return () => { active = false; };
  }, [logo]);
  useEffect(() => {
    const c = canvas.current?.getContext("2d"); if (!c) return;
    c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 240, 220);
    const radius = config.size * 1.2, ring = config.ring, images = ring ? createPlanetRings(ring, 320) : undefined;
    const drawRing = (layer: HTMLCanvasElement) => {
      c.save(); c.translate(120, 110); c.rotate(ring!.tilt); c.scale(1, ring!.flatten);
      c.drawImage(layer, -radius * 2.45, -radius * 2.45, radius * 4.9, radius * 4.9); c.restore();
    };
    if (images) drawRing(images.back);
    const fill = c.createRadialGradient(110, 100, 0, 120, 110, radius);
    fill.addColorStop(0, config.appearance.light); fill.addColorStop(.5, config.color); fill.addColorStop(1, config.appearance.dark);
    if (!image) { c.fillStyle = fill; c.beginPath(); c.arc(120, 110, radius, 0, Math.PI * 2); c.fill(); }
    if (image) { const scale = radius * 1.7 / Math.max(image.naturalWidth, image.naturalHeight); c.drawImage(image, 120 - image.naturalWidth * scale / 2, 110 - image.naturalHeight * scale / 2, image.naturalWidth * scale, image.naturalHeight * scale); }
    c.strokeStyle = `rgba(${config.appearance.atmosphere.join(",")},${config.appearance.rim})`; c.lineWidth = 1.5;
    if (!image) { c.beginPath(); c.arc(120, 110, radius + 1, 0, Math.PI * 2); c.stroke(); }
    if (images) { drawRing(images.front); disposePlanetRings(images); }
  }, [config, image]);
  const orbit = 16 + config.orbitRadius * 24;
  return <div className="personalization-preview">
    <canvas ref={canvas} width="480" height="440" aria-label="外观预览" role="img" />
    <svg viewBox="0 0 240 120" role="img" aria-label="轨道示意">
      <ellipse cx="120" cy="60" rx={orbit} ry={orbit * .35} fill="none" stroke="currentColor" strokeOpacity=".3" />
      <circle cx="120" cy="60" r="5" fill="currentColor" />
      <circle cx={120 + Math.cos(config.orbitAngle) * orbit} cy={60 + Math.sin(config.orbitAngle) * orbit * .35} r="4" fill={config.color} />
    </svg>
  </div>;
}
