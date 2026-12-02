import { useLayoutEffect, useRef, type RefObject } from "react";

/** A top-layer menu follows its trigger without participating in form layout. */
export function useAnchoredPopover(open: boolean, root: RefObject<HTMLElement | null>, trigger: RefObject<HTMLElement | null>, menu: RefObject<HTMLElement | null>, onClose: (restoreFocus?: boolean) => void,
  { minWidth = 0, maxWidth = Infinity, maxHeight = 320, minSpace = 280, align = "start", viewportFallback = false }: { minWidth?: number; maxWidth?: number; maxHeight?: number; minSpace?: number; align?: "start" | "end"; viewportFallback?: boolean } = {}) {
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const popup = menu.current, anchor = trigger.current;
    if (!open || !popup || !anchor) return;
    popup.showPopover();
    const position = () => {
      const bounds = anchor.getBoundingClientRect(), viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0, left = viewport?.offsetLeft ?? 0;
      const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
      if (bounds.bottom < top || bounds.top > top + height) { close.current(); return; }
      const below = Math.max(0, top + height - bounds.bottom - 16), above = Math.max(0, bounds.top - top - 16);
      const upward = below < minSpace && above > below, menuWidth = Math.min(Math.max(bounds.width, minWidth), maxWidth, width - 24);
      const overlap = viewportFallback && Math.max(above, below) < minSpace;
      popup.style.width = `${menuWidth}px`;
      popup.style.maxHeight = `${Math.min(maxHeight, overlap ? height - 24 : upward ? above : below)}px`;
      popup.style.left = `${Math.max(left + 12, Math.min(align === "end" ? bounds.right - menuWidth : bounds.left, left + width - menuWidth - 12))}px`;
      const anchorTop = upward ? bounds.top - popup.offsetHeight - 8 : bounds.bottom + 8;
      popup.style.top = `${overlap ? Math.max(top + 12, Math.min(anchorTop, top + height - popup.offsetHeight - 12)) : anchorTop}px`;
    };
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node) && !anchor.contains(event.target as Node)) close.current(); };
    const scroll = (event: Event) => { if (!popup.contains(event.target as Node)) position(); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopImmediatePropagation(); close.current(true);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(anchor); observer.observe(popup);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", scroll, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", scroll, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      if (popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [open, root, trigger, menu, minWidth, maxWidth, maxHeight, minSpace, align, viewportFallback]);
}
