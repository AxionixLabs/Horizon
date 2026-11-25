import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

interface DialogProps {
  id: string;
  titleId: string;
  descriptionId?: string;
  className: string;
  backdropClassName: string;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
}

const dialogStack: HTMLElement[] = [];

/** Render inside a body portal, outside the page it makes inert. */
export function Dialog({ id, titleId, descriptionId, className, backdropClassName, initialFocus, returnFocus, onClose, children }: DialogProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const backdropPressed = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const root = dialog.current!;
    dialogStack.push(root);
    const isTop = () => dialogStack.at(-1) === root;
    const previousFocus = returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const siblings = [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.contains(root) && !node.hasAttribute("data-dialog-announcements"));
    // The application shell is nested under #root, so it is not a body-level
    // sibling. Track it explicitly so consumers can observe and restore the
    // same inert state while a nested dialog is open.
    const pageShell = document.querySelector<HTMLElement>("#app-shell, #settings-shell");
    const inertTargets = pageShell && !root.contains(pageShell) && !siblings.includes(pageShell) ? [...siblings, pageShell] : siblings;
    const previousInert = inertTargets.map(node => [node, node.inert] as const);
    previousInert.forEach(([node]) => { node.inert = true; });
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    const focusable = () => [...root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]')]
      .filter(node => node.tabIndex >= 0 && !node.matches(":disabled") && !node.closest("[hidden], [inert]") && node.getClientRects().length > 0);
    const focusInside = () => {
      const items = focusable(), preferred = initialFocus?.current;
      (preferred && items.includes(preferred) ? preferred : items[0] ?? root).focus({ preventScroll: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTop()) return;
      if (root.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        if (root.querySelector("[data-dialog-popup]:popover-open")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      } else if (event.key === "Tab") {
        const items = focusable(), first = items[0], last = items.at(-1);
        if (!first || !root.contains(document.activeElement)) { event.preventDefault(); (first ?? root).focus(); }
        else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    const onFocus = (event: FocusEvent) => { if (isTop() && !root.contains(event.target as Node) && !(event.target as Element)?.closest("[data-dialog-announcements]")) focusInside(); };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocus);
    focusInside();
    return () => {
      dialogStack.splice(dialogStack.indexOf(root), 1);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocus);
      previousInert.forEach(([node, value]) => { node.inert = value; });
      document.documentElement.style.overflow = overflow;
      if (previousFocus?.isConnected && !previousFocus.closest("[inert], [hidden]")) previousFocus.focus({ preventScroll: true });
    };
  }, [initialFocus, returnFocus]);
  return <div id={id} className={backdropClassName} data-platform-dialog onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget; }} onClick={event => { if (backdropPressed.current && event.target === event.currentTarget) close.current(); backdropPressed.current = false; }}>
    <div className={className} ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1}>{children}</div>
  </div>;
}
