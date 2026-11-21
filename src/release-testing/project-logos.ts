import { PROJECT_LOGO_DATA } from "./project-logo-data.js";

// Presentation aliases only: never rename or merge user-configured projects.
const aliases: Readonly<Record<string, keyof typeof PROJECT_LOGO_DATA>> = {
  "neewer home": "home",
  "home": "home",
  "neewer studio": "studio",
  "studio": "studio",
  "neewer flash": "flash",
  "flash": "flash",
  "neewer mic": "mic",
  "mic": "mic",
  "neewer teleprompter": "teleprompter",
  "teleprompter": "teleprompter",
  "neewer control center": "control-center",
  "neewer control center (ncc)": "control-center",
  "neewer control center(ncc)": "control-center",
  "control center": "control-center",
  "control center (ncc)": "control-center",
  "neewer ncc": "control-center",
  "ncc": "control-center",
  "neewer studio tablet": "studio-tablet",
  "studio tablet": "studio-tablet",
};

const GENERIC_PROJECT_LOGO = "data:image/svg+xml;base64," + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#E8F1EF"/><path d="M35 47.5 64 31l29 16.5v33L64 97 35 80.5z" fill="#176F70" opacity=".16"/><path d="M35 47.5 64 64l29-16.5M64 64v33M35 47.5v33L64 97l29-16.5v-33" fill="none" stroke="#176F70" stroke-width="6" stroke-linejoin="round"/><circle cx="64" cy="31" r="9" fill="#C77B1A"/></svg>',
).toString("base64");

export const PROJECT_LOGO_CONFIG = { images: PROJECT_LOGO_DATA, aliases, generic: GENERIC_PROJECT_LOGO } as const;

export const PROJECT_LOGO_STYLES = `
    .project-logo { display:block; width:28px; height:28px; flex:0 0 28px; object-fit:contain; border-radius:7px; background:#fff; user-select:none; }
    .project-logo.is-generic { padding:5px; background:var(--mist); }
    .custom-select .project-logo { width:22px; height:22px; flex-basis:22px; border-radius:5px; }
`;
