import { useLayoutEffect, useRef, type RefObject } from "react";

/** Decorative layers update outside React; no render loop, global pointer listener, or idle timer. */
export function useNavigationGlass(root: RefObject<HTMLElement | null>, nav: RefObject<HTMLElement | null>,
  lens: RefObject<HTMLDivElement | null>, sheen: RefObject<HTMLDivElement | null>, layoutKey: string) {
  const move = useRef<(animate: boolean) => void>(() => {});
  useLayoutEffect(() => {
    const surface = root.current, navigation = nav.current, selection = lens.current, light = sheen.current;
    if (!surface || !navigation || !selection || !light) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fine = window.matchMedia("(min-width: 721px) and (hover: hover) and (pointer: fine)");
    const opaque = window.matchMedia("(prefers-reduced-transparency: reduce), (forced-colors: active)");
    let animation: Animation | undefined, frame = 0, bounds: DOMRect | undefined;
    let last = "", point = { x: 0, y: 0 };
    move.current = animate => {
      const active = navigation.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!active) { delete navigation.dataset.glassReady; animation?.cancel(); last = ""; return; }
      const container = navigation.getBoundingClientRect(), target = active.getBoundingClientRect();
      const x = target.left - container.left + navigation.scrollLeft, y = target.top - container.top + navigation.scrollTop;
      const next = [x, y, target.width, target.height].join(":");
      if (next === last) return;
      const previous = selection.getBoundingClientRect(), initialized = !!last;
      animation?.cancel();
      Object.assign(selection.style, { width: `${target.width}px`, height: `${target.height}px`, transform: `translate(${x}px, ${y}px)` });
      navigation.dataset.glassReady = "true"; last = next;
      if (!animate || !initialized || reduced.matches) return;
      const offsetX = previous.left - target.left, offsetY = previous.top - target.top;
      const stretchX = previous.width / target.width, stretchY = previous.height / target.height;
      const distance = Math.hypot(offsetX, offsetY);
      animation = selection.animate([
        { transform: `translate(${x + offsetX}px, ${y + offsetY}px) scale(${stretchX}, ${stretchY})` },
        { transform: `translate(${x + offsetX * .5}px, ${y + offsetY * .5}px) scale(${Math.abs(offsetX) > Math.abs(offsetY) ? 1.035 : .99}, ${Math.abs(offsetY) > 4 ? 1.04 : 1})`, offset: .5 },
        { transform: `translate(${x}px, ${y}px) scale(1)` },
      ], { duration: Math.min(320, 220 + distance * .25), easing: "cubic-bezier(.22,.61,.36,1)" });
    };
    const hide = () => { if (frame) cancelAnimationFrame(frame); frame = 0; bounds = undefined; delete surface.dataset.glassHover; };
    const pointer = (event: PointerEvent) => {
      if (event.pointerType === "touch" || !fine.matches || reduced.matches || opaque.matches || document.hidden) return;
      bounds ??= surface.getBoundingClientRect();
      point = { x: event.clientX - bounds.left - 90, y: event.clientY - bounds.top - 90 };
      // Position the light before revealing it, including re-entry after resize or visibility changes.
      if (!surface.dataset.glassHover) {
        light.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
        surface.dataset.glassHover = "true";
        return;
      }
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; light.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`; });
    };
    const resize = new ResizeObserver(() => { move.current(false); bounds = undefined; });
    resize.observe(navigation);
    for (const group of navigation.querySelectorAll(".platform-nav-group")) resize.observe(group);
    const preference = () => {
      animation?.cancel(); bounds = undefined;
      if (reduced.matches || !fine.matches || opaque.matches) hide();
      move.current(false);
    };
    const visibility = () => { if (document.hidden) { animation?.cancel(); hide(); } };
    surface.addEventListener("pointerenter", pointer); surface.addEventListener("pointermove", pointer); surface.addEventListener("pointerleave", hide);
    reduced.addEventListener("change", preference); fine.addEventListener("change", preference); opaque.addEventListener("change", preference); document.addEventListener("visibilitychange", visibility);
    return () => {
      hide(); animation?.cancel(); resize.disconnect();
      surface.removeEventListener("pointerenter", pointer); surface.removeEventListener("pointermove", pointer); surface.removeEventListener("pointerleave", hide);
      reduced.removeEventListener("change", preference); fine.removeEventListener("change", preference); opaque.removeEventListener("change", preference); document.removeEventListener("visibilitychange", visibility);
      move.current = () => {};
    };
  }, [root, nav, lens, sheen]);
  useLayoutEffect(() => { move.current(true); }, [layoutKey]);
}
