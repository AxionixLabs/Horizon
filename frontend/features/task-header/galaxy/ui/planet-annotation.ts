import type { RGB } from "../model/types.js";

/** One overlay for the entire scene; labels never resize hit targets or orbital canvases. */
export function createPlanetAnnotation(root: HTMLElement) {
  const overlay = document.createElement("div"); overlay.className = "galaxy-annotation"; overlay.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const line = document.createElementNS(svg.namespaceURI, "path");
  line.setAttribute("pathLength", "1"); svg.append(line);
  const label = document.createElement("span"); label.className = "galaxy-annotation-label";
  const text = document.createElement("span"); label.append(text); overlay.append(svg, label); root.append(overlay);
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = '12px "Segoe UI", sans-serif';
  let title = "", textWidth = 0, previous = "", shown = false;
  return {
    hide() { if (shown) { shown = false; overlay.classList.remove("is-visible"); } },
    update(name: string, x: number, y: number, radius: number, width: number, height: number, color: RGB, placement: "above" | "below" = "above") {
      if (title !== name) { title = name; text.textContent = name; textWidth = Math.ceil(measure.measureText(name).width); }
      const span = Math.min(textWidth, 300, Math.max(40, width - 40));
      const leftward = x + radius + 24 + span > width - 16;
      const left = Math.max(16, Math.min(width-span-16, leftward ? x-radius-24-span : x+radius+24));
      const top = Math.max(12, Math.min(height-36, placement === "below" ? y+radius+12 : y-radius-28));
      const edge = leftward ? left+span : left, baseline = top+22;
      const direction = leftward ? -1 : 1;
      const startX = x+direction*(radius+3), startY = y+radius*.22*(placement === "below" ? 1 : -1);
      const key = [left,top,span,startX,startY,edge,baseline,color.join(",")].map(value => typeof value === "number" ? value.toFixed(2) : value).join("/");
      if (key !== previous) {
        previous = key; label.style.transform = `translate3d(${left.toFixed(2)}px,${top.toFixed(2)}px,0)`;
        label.style.maxWidth = `${span}px`; overlay.style.color = `rgb(${color.join(",")})`;
        line.setAttribute("d", `M${startX.toFixed(2)},${startY.toFixed(2)} L${edge.toFixed(2)},${baseline.toFixed(2)}`);
      }
      if (!shown) { shown = true; overlay.classList.add("is-visible"); }
    },
    dispose() { overlay.remove(); },
  };
}
