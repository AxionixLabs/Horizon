let locks = 0;
let previousOverflow = "";

/** Nested surfaces release only their own lock, including when the lower surface closes first. */
export function lockDocumentScroll(): () => void {
  if (locks++ === 0) {
    previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--locks === 0) document.documentElement.style.overflow = previousOverflow;
  };
}
