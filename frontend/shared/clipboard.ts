/** Keep the fallback inside its dialog so modal focus guards do not undo selection. */
export async function copyText(text: string, source: HTMLElement): Promise<void> {
  if (typeof navigator.clipboard?.writeText === "function") {
    try { await navigator.clipboard.writeText(text); return; }
    catch { /* Some browsers expose the API but deny clipboard permissions. */ }
  }

  const container = source.closest<HTMLElement>('[role="dialog"], dialog[open]') ?? document.body;
  if (!source.isConnected) throw new Error("Copy source is no longer available");
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const fieldSelection = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
    ? { start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection } : undefined;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none;font-size:16px";
  container.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, text.length);
    // Plain HTTP has no Clipboard API; the browser's copy command still works
    // from a user click. A false return must not be reported as a successful copy.
    if (!document.execCommand("copy")) throw new Error("Clipboard copy was rejected");
  } finally {
    field.value = "";
    field.remove();
    if (focused?.isConnected) focused.focus({ preventScroll: true });
    if (fieldSelection?.start != null && fieldSelection.end != null && (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)) {
      focused.setSelectionRange(fieldSelection.start, fieldSelection.end, fieldSelection.direction ?? undefined);
    }
    selection?.removeAllRanges();
    for (const range of ranges) selection?.addRange(range);
  }
}
