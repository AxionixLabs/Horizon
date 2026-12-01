import { supernovaPhase, supernovaRadius, type SupernovaVisit } from "../effects/supernova.js";
import { updateExternalLink } from "./external-link.js";

/** Hit areas follow only the visible explosion/remnants and share the engine's frame. */
export function createSupernovaLinks(root: HTMLElement, hold: (value: boolean) => void) {
  const links = new Map<number, HTMLAnchorElement>(), hovered = new Set<number>(), focused = new Set<number>();
  let url: string | undefined;
  const sync = () => hold(Boolean(hovered.size || focused.size));
  const clear = () => { for (const link of links.values()) link.remove(); links.clear(); hovered.clear(); focused.clear(); sync(); };
  return {
    setUrl(value: string | undefined) { url = value; for (const link of links.values()) updateExternalLink(link, url); },
    update(visits: readonly SupernovaVisit[], width: number, height: number) {
      const visible = visits.filter(visit => supernovaPhase(visit).opacity > .05), ids = new Set(visible.map(visit => visit.seed));
      for (const [id, link] of links) if (!ids.has(id)) { link.remove(); links.delete(id); hovered.delete(id); focused.delete(id); }
      for (const visit of visible) {
        let link = links.get(visit.seed);
        if (!link) {
          link = document.createElement("a"); link.className = "galaxy-supernova-link"; link.dataset.galaxyControl = "";
          link.setAttribute("aria-label", "超新星，在新标签页打开"); link.title = "超新星";
          link.addEventListener("pointerenter", event => { if (event.pointerType !== "touch" && !event.buttons) { hovered.add(visit.seed); sync(); } });
          const leave = () => { hovered.delete(visit.seed); sync(); };
          link.addEventListener("pointerleave", leave); link.addEventListener("pointercancel", leave);
          link.addEventListener("focus", () => { focused.add(visit.seed); sync(); });
          link.addEventListener("blur", () => { focused.delete(visit.seed); sync(); });
          updateExternalLink(link, url); links.set(visit.seed, link); root.append(link);
        }
        const size = Math.max(44, Math.min(120, supernovaRadius(width, height, visit.design.scale) * supernovaPhase(visit).expansion * .6));
        link.style.width = link.style.height = `${size}px`;
        link.style.transform = `translate3d(${visit.design.x * width - size / 2}px,${visit.design.y * height - size / 2}px,0)`;
      }
      sync();
    },
    release() { hovered.clear(); focused.clear(); sync(); },
    dispose: clear,
  };
}
