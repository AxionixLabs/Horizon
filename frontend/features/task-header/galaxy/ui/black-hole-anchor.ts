import { blackHolePlacement } from "../render/black-hole.js";
import { DEBRIS_SIZE } from "../render/tidal-debris.js";
import { updateExternalLink } from "./external-link.js";

/** External destination with its own hover hold, independent of task queues. */
export function createBlackHoleAnchor(root: HTMLElement, canvas: HTMLCanvasElement, debris: HTMLCanvasElement, hold: (held: boolean) => void) {
  const anchor = document.createElement("a");
  anchor.className = "galaxy-black-hole"; anchor.setAttribute("aria-label", "黑洞，在新标签页打开"); anchor.title = "黑洞";
  anchor.dataset.galaxyControl = "";
  canvas.setAttribute("aria-hidden", "true");
  debris.setAttribute("aria-hidden", "true");
  debris.style.width = `${DEBRIS_SIZE.width / 160 * 100}%`; debris.style.height = `${DEBRIS_SIZE.height / 112 * 100}%`;
  debris.style.left = `${(80 - DEBRIS_SIZE.x) / 160 * 100}%`; debris.style.top = `${(51 - DEBRIS_SIZE.y) / 112 * 100}%`;
  anchor.append(debris, canvas); root.append(anchor);
  let active = false, hovered = false, focused = false;
  const sync = () => hold(active && (hovered || focused));
  const enter = (event: PointerEvent) => {
    if (event.pointerType !== "touch" && !event.buttons) { hovered = true; sync(); }
  };
  const leave = () => { hovered = false; sync(); };
  const focus = () => { focused = true; sync(); }, blur = () => { focused = false; sync(); };
  anchor.addEventListener("pointerenter", enter); anchor.addEventListener("pointerleave", leave); anchor.addEventListener("pointercancel", leave);
  anchor.addEventListener("focus", focus); anchor.addEventListener("blur", blur);
  return {
    update(url: string | undefined) { updateExternalLink(anchor, url); },
    resize(width: number, height: number) {
      const { x, y, scale } = blackHolePlacement(width, height);
      anchor.style.width = `${160 * scale}px`; anchor.style.height = `${112 * scale}px`;
      anchor.style.transform = `translate3d(${x}px,${y}px,0)`;
    },
    setActive(value: boolean) { active = value; if (!active) { hovered = focused = false; } sync(); },
    dispose() { anchor.removeEventListener("pointerenter", enter); anchor.removeEventListener("pointerleave", leave); anchor.removeEventListener("pointercancel", leave); anchor.removeEventListener("focus", focus); anchor.removeEventListener("blur", blur); anchor.remove(); },
  };
}
