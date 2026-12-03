import { useEffect, useRef, useState } from "react";
import { THEMES } from "../../src/management-ui/themes.js";
import { Icon } from "../shared/Icon.js";
import { applyTheme, savedTheme } from "./theme.js";
import { platformStorageKey } from "../../src/branding.js";

export function ThemePicker() {
  const [theme, setTheme] = useState(savedTheme);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    applyTheme(theme);
    try { localStorage.setItem(platformStorageKey("theme"), theme.id); } catch { /* Storage can be disabled. */ }
  }, [theme]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div className="platform-theme" ref={root}>
    <button className="platform-button" type="button" ref={trigger} aria-expanded={open} aria-controls="platform-themes" onClick={() => setOpen(!open)}><Icon name="theme" /><span>{theme.name}</span></button>
    {open && <section className="platform-theme-panel" id="platform-themes" aria-label="选择平台主题"><div className="platform-theme-heading"><h2>工作空间主题</h2><button type="button" aria-label="关闭主题选择" onClick={() => { setOpen(false); trigger.current?.focus(); }}><Icon name="close" /></button></div><p>两套亮色 · 两套暗色，所有管理页面共用</p><div className="platform-theme-grid">{THEMES.map(option => <button key={option.id} type="button" aria-pressed={theme.id === option.id} onClick={() => { setTheme(option); setOpen(false); trigger.current?.focus(); }}><span className="platform-theme-preview" data-theme-preview={option.id}><i /><b /></span><span>{option.name}</span></button>)}</div></section>}
  </div>;
}
