import type { RGB } from "../model/types.js";
import type { HeaderProject } from "../../contracts.js";

/** One overlay for the entire scene; labels never resize hit targets or orbital canvases. */
export function createPlanetAnnotation(root: HTMLElement) {
  const overlay = document.createElement("div"); overlay.className = "galaxy-annotation"; overlay.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const line = document.createElementNS(svg.namespaceURI, "path");
  line.setAttribute("pathLength", "1"); svg.append(line);
  const label = document.createElement("span"); label.className = "galaxy-annotation-label";
  const text = document.createElement("span"); label.append(text); overlay.append(svg, label); root.append(overlay);
  const card = document.createElement("div"); card.className = "galaxy-application-card"; card.hidden = true;
  const heading = document.createElement("div"); heading.className = "galaxy-application-heading";
  const name = document.createElement("strong"), dot = document.createElement("span"); dot.className = "galaxy-application-dot";
  heading.append(name, dot);
  const person = document.createElement("div"); person.className = "galaxy-application-person";
  const avatar = document.createElement("span"), owner = document.createElement("span"); avatar.className = "galaxy-application-avatar"; person.append(avatar, owner);
  const task = document.createElement("p"); task.className = "galaxy-application-task";
  card.append(heading, person, task); overlay.append(card);
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = '12px "Segoe UI", sans-serif';
  let title = "", textWidth = 0, previous = "", shown = false;
  let previousApplication: HeaderProject["application"], cardWidth = 0, cardHeight = 0, headingCenter = 0, cardTitle = "";
  return {
    hide() { if (shown) { shown = false; overlay.classList.remove("is-visible"); } },
    update(titleText: string, x: number, y: number, radius: number, width: number, height: number, color: RGB, placement: "above" | "below" = "above", application?: HeaderProject["application"]) {
      if (application) {
        label.hidden = true; card.hidden = false;
        const nextWidth = Math.min(280, Math.max(120, width - 32));
        if (application !== previousApplication || nextWidth !== cardWidth || cardTitle !== titleText) {
          previousApplication = application; cardWidth = nextWidth; cardTitle = titleText;
          name.textContent = titleText; owner.textContent = application.ownerName;
          avatar.textContent = [...application.ownerName][0] ?? ""; person.hidden = !application.ownerName;
          task.textContent = application.recentTask?.title ?? ""; task.hidden = !application.recentTask;
          card.style.width = `${cardWidth}px`; cardHeight = card.offsetHeight;
          headingCenter = heading.offsetTop + heading.offsetHeight / 2;
        }
        const leftward = x + radius + 24 + cardWidth > width - 16;
        const left = Math.max(16, Math.min(width - cardWidth - 16, leftward ? x - radius - 24 - cardWidth : x + radius + 24));
        const top = Math.max(12, Math.min(height - cardHeight - 12, y - cardHeight / 2));
        const edge = leftward ? left + cardWidth : left, endY = top + headingCenter;
        const startX = x + (leftward ? -1 : 1) * (radius + 4);
        const key = ["application", left, top, startX, y, edge, endY, color.join(",")].join("/");
        if (key !== previous) {
          previous = key; card.style.transform = `translate3d(${left.toFixed(2)}px,${top.toFixed(2)}px,0)`;
          overlay.style.color = `rgb(${color.join(",")})`;
          line.setAttribute("d", `M${startX.toFixed(2)},${y.toFixed(2)} L${(edge + (leftward ? 12 : -12)).toFixed(2)},${endY.toFixed(2)} L${edge.toFixed(2)},${endY.toFixed(2)}`);
        }
        if (!shown) { shown = true; overlay.classList.add("is-visible"); }
        return;
      }
      label.hidden = false; card.hidden = true;
      if (title !== titleText) { title = titleText; text.textContent = titleText; textWidth = Math.ceil(measure.measureText(titleText).width); }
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
