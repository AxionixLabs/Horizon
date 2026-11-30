import { blackHolePlacement } from "../render/black-hole.js";

/** Pointer dwell is an interaction timer, never an animation clock. */
export function createBlackHoleAnchor(root: HTMLElement, canvas: HTMLCanvasElement, debris: HTMLCanvasElement, open?: (anchor: HTMLElement, preview: boolean) => void) {
  const button = document.createElement("button"), caption = document.createElement("span");
  button.type = "button"; button.className = "galaxy-black-hole"; button.dataset.galaxyControl = "attention";
  button.setAttribute("aria-haspopup", "dialog"); button.setAttribute("aria-expanded", "false");
  canvas.setAttribute("aria-hidden", "true"); caption.className = "galaxy-black-hole-caption"; caption.setAttribute("aria-hidden", "true");
  debris.setAttribute("aria-hidden", "true");
  button.append(debris, canvas, caption); root.append(button);
  let timer: ReturnType<typeof setTimeout> | undefined, active = false;
  const cancel = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const enter = (event: PointerEvent) => {
    cancel();
    if (event.pointerType === "touch" || event.buttons || !active || !open) return;
    timer = setTimeout(() => { timer = undefined; if (active) open(button, true); }, 240);
  };
  const click = () => { cancel(); if (active) open?.(button, false); };
  button.addEventListener("pointerenter", enter); button.addEventListener("pointerleave", cancel); button.addEventListener("click", click);
  return {
    update(count: number, expanded: boolean) {
      const text = `注意队列 · ${count > 99 ? "99+" : count}`;
      if (caption.textContent !== text) caption.textContent = text;
      button.setAttribute("aria-label", `黑洞 · 全部项目注意队列，${count} 项任务`);
      button.setAttribute("aria-expanded", String(expanded));
    },
    resize(width: number, height: number) {
      const { x, y, scale } = blackHolePlacement(width, height);
      button.style.width = `${160 * scale}px`; button.style.height = `${112 * scale}px`;
      button.style.transform = `translate3d(${x}px,${y}px,0)`;
    },
    setActive(value: boolean) { active = value; if (!active) cancel(); },
    dispose() { cancel(); button.removeEventListener("pointerenter", enter); button.removeEventListener("pointerleave", cancel); button.removeEventListener("click", click); button.remove(); },
  };
}
