import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { lockDocumentScroll } from "../../shared/document-scroll.js";

/** Promote the existing host to the top layer; the renderer and its camera stay mounted. */
export function useHeaderPresentation(root: RefObject<HTMLElement | null>, frame: RefObject<HTMLElement | null>, active: boolean, reducedMotion: boolean) {
  const [enlarged, setEnlarged] = useState(false);
  const sizeButton = useRef<HTMLButtonElement>(null), animation = useRef<Animation | null>(null);
  const origin = useRef<DOMRect | null>(null), position = useRef({ x: 0, y: 0 });
  const closing = useRef(false), restoreFocus = useRef(false), latest = useRef({ active, reducedMotion });
  latest.current = { active, reducedMotion };
  const reset = useCallback(() => {
    restoreFocus.current = false;
    animation.current?.cancel(); animation.current = null;
    setEnlarged(false);
  }, []);
  const close = useCallback(() => {
    const element = root.current, destination = frame.current;
    if (!element || !destination || closing.current) return;
    closing.current = true; restoreFocus.current = true;
    const current = getComputedStyle(element).transform;
    animation.current?.cancel();
    if (latest.current.reducedMotion) { setEnlarged(false); return; }
    const to = destination.getBoundingClientRect(), full = element.getBoundingClientRect();
    const transition = element.animate([
      { transform: current },
      { transform: `translate(${to.x - full.x}px, ${to.y - full.y}px) scale(${to.width / full.width}, ${to.height / full.height})` },
    ], { duration: 260, easing: "cubic-bezier(.22,.8,.25,1)", fill: "forwards" });
    animation.current = transition;
    transition.onfinish = () => setEnlarged(false);
  }, [root, frame]);
  const toggleSize = () => {
    if (enlarged) { close(); return; }
    const element = root.current;
    if (!element || !frame.current) return;
    origin.current = element.getBoundingClientRect();
    frame.current.style.height = `${origin.current.height}px`;
    position.current = { x: window.scrollX, y: window.scrollY };
    setEnlarged(true);
  };
  useLayoutEffect(() => {
    if (!active) reset();
  }, [active, reset]);
  useLayoutEffect(() => {
    if (!enlarged || !root.current) return;
    const element = root.current, placeholder = frame.current;
    closing.current = false;
    element.showPopover();
    const page = document.documentElement;
    const gutter = Math.max(0, window.innerWidth - page.getBoundingClientRect().width);
    const previousGutter = page.style.scrollbarGutter, previousPadding = page.style.paddingRight;
    const padding = parseFloat(getComputedStyle(page).paddingRight) || 0;
    const unlock = lockDocumentScroll();
    // A stable scrollbar gutter clips top-layer paint too. Preserve the page's
    // content width with padding while allowing the scene to reach the right edge.
    page.style.scrollbarGutter = "auto";
    page.style.paddingRight = `${padding + gutter}px`;
    const from = origin.current, full = element.getBoundingClientRect();
    if (from && !latest.current.reducedMotion) {
      animation.current = element.animate([
        { transform: `translate(${from.x - full.x}px, ${from.y - full.y}px) scale(${from.width / full.width}, ${from.height / full.height})` },
        { transform: "none" },
      ], { duration: 360, easing: "cubic-bezier(.22,.8,.25,1)" });
    }
    sizeButton.current?.focus({ preventScroll: true });
    const anotherSurface = () => [...document.querySelectorAll('[data-platform-dialog], dialog[open], [popover]:popover-open')].some(node => node !== element);
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || anotherSurface()) return;
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key !== "Tab") return;
      const items = [...element.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')]
        .filter(node => !node.matches(":disabled") && !node.closest("[inert], [hidden]") && node.getClientRects().length > 0);
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus({ preventScroll: true }); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus({ preventScroll: true }); }
    };
    // A task dialog opened from an attention popover must appear above the scene.
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && !element.contains(target) && !target.closest("[popover]:popover-open, [data-dialog-announcements]")) reset();
    };
    const resize = () => { animation.current?.cancel(); if (closing.current) setEnlarged(false); };
    document.addEventListener("keydown", keyDown);
    document.addEventListener("focusin", focus);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("keydown", keyDown);
      document.removeEventListener("focusin", focus);
      window.removeEventListener("resize", resize);
      animation.current?.cancel(); animation.current = null;
      if (element.matches(":popover-open")) element.hidePopover();
      page.style.scrollbarGutter = previousGutter;
      page.style.paddingRight = previousPadding;
      unlock();
      if (placeholder) placeholder.style.removeProperty("height");
      if (latest.current.active) window.scrollTo({ left: position.current.x, top: position.current.y, behavior: "instant" });
      if (restoreFocus.current && sizeButton.current?.isConnected) sizeButton.current.focus({ preventScroll: true });
      closing.current = false; restoreFocus.current = false;
    };
  }, [enlarged, root, frame, close, reset]);
  return { enlarged, sizeButton, toggleSize, resetSize: reset };
}
