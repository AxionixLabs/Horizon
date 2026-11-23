export const THEMES = [
  { id: "blueprint", name: "白昼蓝图", mode: "light" },
  { id: "paper", name: "暖纸青松", mode: "light" },
  { id: "ocean", name: "深海微光", mode: "dark" },
  { id: "amber", name: "墨夜琥珀", mode: "dark" },
] as const;

export function resolveTheme(value: string | null) {
  const matched = THEMES.find(theme => theme.id === value);
  if (matched) return matched;
  // The former twelve themes were light: preserve that preference when migrating.
  const warm = value !== null && /^(1|2|5|7|8|10)$/.test(value);
  return THEMES[warm ? 1 : 0];
}
