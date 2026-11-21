import { useEffect, useRef, useState } from "react";
import { THEMES, THEME_SURFACES } from "../../src/management-ui/themes.js";
import { Icon } from "../shared/Icon.js";

function savedTheme() { try { return Number(localStorage.getItem("relayhub.theme") || 0); } catch { return 0; } }
function validTheme(value: number) { return Number.isInteger(value) && value >= 0 && value < THEMES.length ? value : 0; }

export function ThemePicker() {
  const [index, setIndex] = useState(() => validTheme(savedTheme()));
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const theme = THEMES[index]!, surface = THEME_SURFACES[index]!;
    const values = { "--nav": theme[1], "--accent": theme[2], "--mist": theme[3], "--theme-primary": theme[2], "--theme-secondary": theme[1], "--theme-accent-ink": theme[2], "--blue-pale": theme[3], "--nav-muted": surface[3] };
    const names = ["--paper", "--panel", "--ink", "--muted", "--line", "--blue"];
    for (const [name, value] of Object.entries(values)) document.documentElement.style.setProperty(name, value);
    surface.forEach((value, i) => document.documentElement.style.setProperty(names[i]!, value));
    document.documentElement.dataset.theme = String(index);
    try { localStorage.setItem("relayhub.theme", String(index)); } catch { /* Storage can be disabled. */ }
  }, [index]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div className="platform-theme" ref={root}>
    <button className="platform-button" type="button" ref={trigger} aria-expanded={open} aria-controls="platform-themes" onClick={() => setOpen(!open)}><Icon name="theme" /><span>{THEMES[index]![0]}</span></button>
    {open && <section className="platform-theme-panel" id="platform-themes" aria-label="选择平台主题"><div className="platform-theme-heading"><h2>工作空间主题</h2><button type="button" aria-label="关闭主题选择" onClick={() => { setOpen(false); trigger.current?.focus(); }}><Icon name="close" /></button></div><p>所有管理页面共用同一主题</p><div className="platform-theme-grid">{THEMES.map((theme, i) => <button key={theme[0]} type="button" aria-pressed={index === i} onClick={() => { setIndex(i); setOpen(false); trigger.current?.focus(); }}><span className="platform-theme-preview" style={{ background: THEME_SURFACES[i]![0], borderColor: THEME_SURFACES[i]![4] }}><i style={{ background: theme[1] }} /><b style={{ background: theme[2] }} /></span><span>{theme[0]}</span></button>)}</div></section>}
  </div>;
}
