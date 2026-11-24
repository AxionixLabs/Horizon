import { pinyin } from "pinyin-pro";

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\s·._-]+/g, "");
}

function variants(value: string): string[] {
  const text = value.trim();
  if (!text) return [];
  const parts = pinyin(text, { toneType: "none", type: "array" }) as string[];
  const initials = parts.map(part => part[0] ?? "").join("");
  return [...new Set([normalize(text), normalize(parts.join("")), normalize(initials)].filter(Boolean))];
}

/** Matches Chinese text, full pinyin and pinyin initials without changing display labels. */
export function matchesPersonQuery(query: string, ...values: Array<string | undefined>): boolean {
  const needle = normalize(query);
  if (!needle) return true;
  return values.some(value => value !== undefined && variants(value).some(candidate => candidate.includes(needle)));
}
