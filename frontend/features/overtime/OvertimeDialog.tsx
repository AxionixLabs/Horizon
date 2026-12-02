import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";

export function OvertimeDialog({ id, className, onClose, children }: { id: string; className: string; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Cover the reserved document scrollbar gutter without changing page width.
    const measure = () => root.current?.style.setProperty("--ot-viewport-width", `${window.innerWidth}px`);
    measure(); window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure);
  }, []);
  return createPortal(<div className="overtime-app" ref={root}><Dialog id={id} titleId={`${id}-title`} className={className} backdropClassName="overtime-backdrop" onClose={onClose}>{children}</Dialog></div>, document.body);
}
