/** Keep the visible chapter anchored when its markup or editing controls change. */
export function preserveReportPosition(root: HTMLElement, action: () => void): void {
  const anchor = [...root.querySelectorAll<HTMLElement>("[data-report-section]")]
    .find(section => section.getBoundingClientRect().bottom > 96);
  const top = anchor?.getBoundingClientRect().top, scroll = window.scrollY;
  action();
  const next = anchor?.id ? root.querySelector<HTMLElement>(`#${anchor.id}`) : undefined;
  window.scrollTo({ top: next && top !== undefined ? scroll + next.getBoundingClientRect().top - top : scroll, behavior: "instant" });
}
