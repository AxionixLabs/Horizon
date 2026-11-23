import type { QaProfile } from "./snapshot.js";

/** The stable product order used by the App QA report surfaces. */
export const QA_APP_PROJECT_ORDER = [
  "Neewer Home",
  "Neewer Studio",
  "Neewer Flash",
  "Neewer Teleprompter",
  "Neewer Mic",
  "Neewer Control Center",
  "Neewer Studio Tablet",
] as const;

const aliases: Record<string, (typeof QA_APP_PROJECT_ORDER)[number]> = {
  home: "Neewer Home",
  studio: "Neewer Studio",
  flash: "Neewer Flash",
  teleprompter: "Neewer Teleprompter",
  mic: "Neewer Mic",
  ncc: "Neewer Control Center",
  "control center": "Neewer Control Center",
  "control center (ncc)": "Neewer Control Center",
  "studio tablet": "Neewer Studio Tablet",
};

function appProjectKey(name: string) {
  return name.trim().replace(/\s+/g, " ").replace(/^neewer\s+/i, "").replace(/\s*[\(（]ncc[\)）]\s*$/i, "").toLocaleLowerCase();
}

/** Canonical App report label. Source/product names are left unchanged. */
export function qaProjectDisplayName(profile: QaProfile, name: string) {
  if (profile !== "app") return name;
  const source = name.trim().replace(/\s+/g, " ");
  return aliases[appProjectKey(source)] ?? (/^neewer\b/i.test(source) ? source.replace(/^neewer\b/i, "Neewer") : `Neewer ${source}`);
}

/** Unknown App projects stay after the seven configured products in source order. */
export function qaProjectRank(profile: QaProfile, name: string) {
  if (profile !== "app") return 0;
  const rank = QA_APP_PROJECT_ORDER.indexOf(qaProjectDisplayName(profile, name) as (typeof QA_APP_PROJECT_ORDER)[number]);
  return rank < 0 ? QA_APP_PROJECT_ORDER.length : rank;
}
