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

export const PROJECT_LOGO_CONFIG = { images: PROJECT_LOGO_DATA, aliases } as const;

export const PROJECT_LOGO_STYLES = `
    .project-logo { display:block; width:28px; height:28px; flex:0 0 28px; object-fit:contain; border-radius:7px; background:#fff; user-select:none; }
    .project-logo.is-generic { padding:5px; background:var(--mist); }
    .custom-select .project-logo { width:22px; height:22px; flex-basis:22px; border-radius:5px; }
`;
