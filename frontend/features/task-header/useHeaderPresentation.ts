import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Size is a host concern. Resizing never reparents or remounts the renderer. */
export function useHeaderPresentation(content: RefObject<HTMLElement | null>, active: boolean, reducedMotion: boolean) {
  const [enlarged, setEnlarged] = useState(false);
  const animation = useRef<Animation | null>(null);
  const resizeFrom = useRef<number | null>(null);
  const returnPosition = useRef<{ x: number; y: number } | null>(null);
  const restorePosition = useRef(false);
  const sizeButton = useRef<HTMLButtonElement>(null);
  const changeSize = useCallback((next: boolean) => {
    resizeFrom.current = content.current?.getBoundingClientRect().height ?? null;
    animation.current?.cancel();
    if (next && !returnPosition.current) returnPosition.current = { x: window.scrollX, y: window.scrollY };
    restorePosition.current = !next;
    setEnlarged(next);
  }, [content]);
  const reset = useCallback(() => {
    animation.current?.cancel();
    animation.current = null;
    resizeFrom.current = null;
    restorePosition.current = false;
    returnPosition.current = null;
    setEnlarged(false);
  }, []);
  useLayoutEffect(() => {
    if (!active) { reset(); return; }
    const element = content.current, from = resizeFrom.current;
    resizeFrom.current = null;
    const restore = () => {
      if (!restorePosition.current) return;
      restorePosition.current = false;
      const position = returnPosition.current;
      returnPosition.current = null;
      if (position) window.scrollTo({ left: position.x, top: position.y, behavior: "instant" });
      if (sizeButton.current?.isConnected) sizeButton.current.focus({ preventScroll: true });
    };
    if (!element || from === null || reducedMotion) { restore(); return; }
    const to = element.getBoundingClientRect().height;
    const current = element.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 360, easing: "cubic-bezier(.22,.8,.25,1)" });
    animation.current = current;
    current.onfinish = () => { animation.current = null; restore(); };
    return () => { current.cancel(); animation.current = null; };
  }, [active, enlarged, reducedMotion, reset, content]);
  useLayoutEffect(() => {
    if (!enlarged || !active) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[data-platform-dialog], dialog[open], [popover]:popover-open')) return;
      event.preventDefault();
      changeSize(false);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active, enlarged, changeSize]);
  return { enlarged, sizeButton, toggleSize: () => changeSize(!enlarged), resetSize: reset };
}
