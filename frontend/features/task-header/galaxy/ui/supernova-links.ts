import { supernovaPhase, supernovaRadius, type SupernovaVisit } from "../effects/supernova.js";
import { updateExternalLink } from "./external-link.js";

/** Hit areas follow only the visible explosion/remnants and share the engine's frame. */
export function createSupernovaLinks(root: HTMLElement, hold: (value: boolean) => void) {
  const links = new Map<number, HTMLAnchorElement>(), hovered = new Set<number>(), focused = new Set<number>();
  const positions = new Map<number, { x: number; y: number; radius: number }>();
  let inspectedId: number | undefined;
  let url: string | undefined;
  let name = "超新星";
  const configureLink = (link: HTMLAnchorElement) => { updateExternalLink(link, url); link.setAttribute("aria-label", `${name}，在新标签页打开`); };
  const sync = () => {
    let next: number | undefined;
    for (const id of focused) next = id;
    for (const id of hovered) next = id;
    if (next !== inspectedId) { inspectedId = next; hold(next !== undefined); }
  };
  const clear = () => { for (const link of links.values()) link.remove(); links.clear(); positions.clear(); hovered.clear(); focused.clear(); sync(); };
  return {
    inspected() { return inspectedId === undefined ? undefined : positions.get(inspectedId); },
    setDestination(value: string | undefined, displayName: string) { url = value; name = displayName; for (const link of links.values()) configureLink(link); },
    update(visits: readonly SupernovaVisit[], width: number, height: number) {
      const visible = visits.filter(visit => supernovaPhase(visit).opacity > .05), ids = new Set(visible.map(visit => visit.seed));
      for (const [id, link] of links) if (!ids.has(id)) { link.remove(); links.delete(id); positions.delete(id); hovered.delete(id); focused.delete(id); }
      for (const visit of visible) {
        let link = links.get(visit.seed);
        if (!link) {
          link = document.createElement("a"); link.className = "galaxy-supernova-link"; link.dataset.galaxyControl = "";
          link.addEventListener("pointerenter", event => { if (event.pointerType !== "touch" && !event.buttons) { hovered.add(visit.seed); sync(); } });
          const leave = () => { hovered.delete(visit.seed); sync(); };
          link.addEventListener("pointerleave", leave); link.addEventListener("pointercancel", leave);
          link.addEventListener("focus", () => { focused.add(visit.seed); sync(); });
          link.addEventListener("blur", () => { focused.delete(visit.seed); sync(); });
          configureLink(link); links.set(visit.seed, link); root.append(link);
        }
        const size = Math.max(44, Math.min(120, supernovaRadius(width, height, visit.design.scale) * supernovaPhase(visit).expansion * .6));
        positions.set(visit.seed, { x: visit.design.x * width, y: visit.design.y * height, radius: size / 2 });
        link.style.width = link.style.height = `${size}px`;
        link.style.transform = `translate3d(${visit.design.x * width - size / 2}px,${visit.design.y * height - size / 2}px,0)`;
      }
      sync();
    },
    release() { hovered.clear(); focused.clear(); sync(); },
    dispose: clear,
  };
}
