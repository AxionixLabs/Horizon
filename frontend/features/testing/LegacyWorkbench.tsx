import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { markup, overlays, mountWorkbench } from "virtual:workbench";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import type { PageId } from "../../app/modules.js";

/** One mount per document. Navigation hides views, never reinitializes scripts.
 * Static trusted markup is generated at build time; runtime data comes from API.
 * This bridge is removed module by module during phase 2. */
export function LegacyWorkbench({ board, view }: { board: WorkflowBoard; view: PageId }) {
  const host = useRef<HTMLDivElement>(null);
  const overlayHost = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (!host.current || !overlayHost.current || mounted.current) return;
    mounted.current = true;
    host.current.innerHTML = markup;
    overlayHost.current.innerHTML = overlays;
    mountWorkbench(board);
  }, [board]);
  useLayoutEffect(() => {
    const settings = host.current?.querySelector<HTMLElement>("#settings-workspace");
    if (settings) settings.hidden = view !== "settings";
  }, [view, board]);
  return <><div className="platform-workbench" ref={host} />{createPortal(<div className="platform-overlays" ref={overlayHost} />, document.body)}</>;
}
