/** Reading position is derived from the report, including when the host scrolls. */
export function mountReportReading(root: HTMLElement, signal: AbortSignal, closeMenu: () => void) {
  const sections = [...root.querySelectorAll<HTMLElement>("[data-report-section]")];
  const links = [...root.querySelectorAll<HTMLElement>("[data-report-nav]")];
  const label = root.querySelector<HTMLElement>("[data-report-current]");
  const count = root.querySelector<HTMLElement>("[data-report-chapter-count]");
  const meter = root.querySelector<HTMLElement>("[data-report-read-meter]");
  const bar = root.querySelector<HTMLElement>("[data-report-read-bar]");
  const percent = root.querySelector<HTMLElement>("[data-report-read-label]");
  const steps = [...root.querySelectorAll<HTMLButtonElement>("[data-report-step]")];
  let activeIndex = -1;
  let frame = 0;
  let arrivalTimer: ReturnType<typeof setTimeout> | undefined;
  let arrived: HTMLElement | undefined;

  const setActive = (index: number) => {
    if (index === activeIndex || !sections[index]) return;
    activeIndex = index;
    const id = sections[index]!.dataset.reportSection;
    links.forEach(link => {
      if (link.dataset.reportNav === id) {
        link.setAttribute("aria-current", "location");
        if (label && link.closest(".rd-toc")) label.textContent = link.getAttribute("aria-label") ?? link.textContent;
      } else link.removeAttribute("aria-current");
    });
    if (count) count.textContent = `${index + 1} / ${sections.length}`;
    steps.forEach(button => { button.disabled = Number(button.dataset.reportStep) < 0 ? index === 0 : index === sections.length - 1; });
  };
  const update = () => {
    frame = 0;
    const rect = root.getBoundingClientRect();
    const travel = Math.max(1, rect.height - innerHeight);
    const progress = Math.round(Math.min(100, Math.max(0, -rect.top / travel * 100)));
    meter?.setAttribute("aria-valuenow", String(progress));
    if (percent) percent.textContent = `${progress}%`;
    if (bar) bar.style.transform = `scaleX(${progress / 100})`;
    const marker = Math.min(180, innerHeight * .2);
    let index = 0;
    sections.forEach((section, position) => { if (section.getBoundingClientRect().top <= marker) index = position; });
    if (rect.top < 0 && rect.bottom <= innerHeight + 2) index = sections.length - 1;
    setActive(index);
  };
  const refresh = () => { if (!frame && !signal.aborted) frame = requestAnimationFrame(update); };
  const navigate = (id: string) => {
    const index = sections.findIndex(section => section.dataset.reportSection === id);
    const section = sections[index];
    if (!section) return;
    closeMenu();
    section.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    section.focus({ preventScroll: true });
    setActive(index);
    clearTimeout(arrivalTimer);
    arrived?.removeAttribute("data-arrived");
    arrived = section;
    section.dataset.arrived = "true";
    arrivalTimer = setTimeout(() => section.removeAttribute("data-arrived"), 800);
  };
  const top = () => {
    closeMenu();
    root.scrollIntoView({ block: "start" });
    setActive(0);
    refresh();
  };
  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const step = event.target.closest<HTMLButtonElement>("[data-report-step]");
    if (!step || step.disabled) return;
    const target = sections[activeIndex + Number(step.dataset.reportStep)]?.dataset.reportSection;
    if (target) navigate(target);
  }, { signal });
  document.addEventListener("scroll", refresh, { capture: true, passive: true, signal });
  window.addEventListener("resize", refresh, { passive: true, signal });
  const observer = new ResizeObserver(refresh);
  observer.observe(root);
  update();
  signal.addEventListener("abort", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(arrivalTimer);
    arrived?.removeAttribute("data-arrived");
  }, { once: true });
  return { navigate, top, refresh };
}
