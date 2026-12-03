import { resolveTheme, type THEMES } from "../../src/management-ui/themes.js";
import { platformStorageKey } from "../../src/branding.js";

export function savedTheme() {
  try { return resolveTheme(localStorage.getItem(platformStorageKey("theme"))); }
  catch { return resolveTheme(null); }
}

export function applyTheme(theme: typeof THEMES[number]) {
  const root = document.documentElement;
  // Remove the previous picker's inline colour tokens during hot reload too.
  for (const name of ["nav", "accent", "mist", "theme-primary", "theme-secondary", "theme-accent-ink", "blue-pale", "nav-muted", "paper", "panel", "ink", "muted", "line", "blue"]) root.style.removeProperty(`--${name}`);
  root.dataset.theme = theme.id;
}
