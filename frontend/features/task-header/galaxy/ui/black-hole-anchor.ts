import { blackHolePlacement } from "../render/black-hole.js";
import { DEBRIS_SIZE } from "../render/tidal-debris.js";

/** Decorative object with its own hover hold; it never opens or selects business content. */
export function createBlackHoleAnchor(root: HTMLElement, canvas: HTMLCanvasElement, debris: HTMLCanvasElement, hold: (held: boolean) => void) {
  const anchor = document.createElement("div");
  anchor.className = "galaxy-black-hole"; anchor.setAttribute("role", "img"); anchor.setAttribute("aria-label", "黑洞");
  anchor.dataset.galaxyControl = "";
  canvas.setAttribute("aria-hidden", "true");
  debris.setAttribute("aria-hidden", "true");
  debris.style.width = `${DEBRIS_SIZE.width / 160 * 100}%`; debris.style.height = `${DEBRIS_SIZE.height / 112 * 100}%`;
  debris.style.left = `${(80 - DEBRIS_SIZE.x) / 160 * 100}%`; debris.style.top = `${(51 - DEBRIS_SIZE.y) / 112 * 100}%`;
  anchor.append(debris, canvas); root.append(anchor);
  let active = false;
  const enter = (event: PointerEvent) => {
    if (event.pointerType !== "touch" && !event.buttons && active) hold(true);
  };
  const leave = () => hold(false);
  anchor.addEventListener("pointerenter", enter); anchor.addEventListener("pointerleave", leave); anchor.addEventListener("pointercancel", leave);
  return {
    update(count: number) { anchor.setAttribute("aria-label", `黑洞，队列 ${count} 项任务`); },
    resize(width: number, height: number) {
      const { x, y, scale } = blackHolePlacement(width, height);
      anchor.style.width = `${160 * scale}px`; anchor.style.height = `${112 * scale}px`;
      anchor.style.transform = `translate3d(${x}px,${y}px,0)`;
    },
    setActive(value: boolean) { active = value; if (!active) hold(false); },
    dispose() { anchor.removeEventListener("pointerenter", enter); anchor.removeEventListener("pointerleave", leave); anchor.removeEventListener("pointercancel", leave); anchor.remove(); },
  };
}
