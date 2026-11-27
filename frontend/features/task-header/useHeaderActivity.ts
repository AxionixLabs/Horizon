import { useEffect, useState, type RefObject } from "react";

/** One host lifecycle for all renderers; animation preference remains a separate input. */
export function useHeaderActivity(root: RefObject<HTMLElement | null>, enabled: boolean) {
  const [inView, setInView] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const preference = () => setReducedMotion(media.matches);
    document.addEventListener("visibilitychange", visibility);
    media.addEventListener("change", preference);
    return () => { document.removeEventListener("visibilitychange", visibility); media.removeEventListener("change", preference); };
  }, []);
  return { active: enabled && inView && visible, reducedMotion };
}
