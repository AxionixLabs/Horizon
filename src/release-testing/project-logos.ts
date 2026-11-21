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

// A neutral PNG resource keeps the default editable, serializable, and usable by browsers that do not accept SVG uploads.
const GENERIC_PROJECT_LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAACqklEQVR42u3dPWobURiFYa/BTcCNd5XGi4j7tM7aspV0wSuY4IBACGPNj0Zzv+88xWkFc98HoUZzH6ZperDcOQQAHAIABoABYAAYAAbAmv15/zvZfXcoAAF6gBA+HIL44QjED0cAAADiJyMAAAAAAAAAAPEzEQAAAAAAAAAAAAAAAEAegN8/nwBIAvAR/NoAaApgTvyOCABYGL8bgngAa+J3QhANYEv8LggAAAAAAAAAIA3ALeID4BsAAAAAAAAAAAAotudfb/+3Jf7pMwAoGP58W+KfD4Bi4dciuPZZABSLvwTB3M8CoFD4PQdAaPgqEFoBGDH86BDaAKgQf0QE5QFUCj8ihLIAKocfCUI5AJ3CjwChDIDO4Y+EMCSAx+8vsfE/Q3B5Hq0BfDzs+RLjn3Z5Fu0BXD5wKoSvziHuGyAJwrVnj/oNkARhzvNG/Qj89uN11qFUhzD3GSMBnNYRwpLw8QC6IVgTPx5ABwhrwwOwEkKn+AAUhXCL8AAUhHDL8AAUgrBHeAAKQNgzPAA7ItgK4R7hARgQwj3DAzAQhCPCAzAIgiPjA3AghKPDAzAABACaAqgEAYBwCACEQwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGj3jiAAXqa9z7jES6ISAXhL2IEIUuKXfE9gZwDeEzgIhITwbd4VXBmAdwUX/zdR5fAt7wuoAMB9AQUgJISPuDNoBADuDCoIISF83L2B9wTg3sDiEBLCx98dfEsA7g5uBiEhPAAb3k/c6bkB+ARBSnwAFtxX0PVZAQAAgGsIOj8nAAuurwMgDEDCAAAAAAAAAAAAABYDgKBvfAAAAAAAAACAIDM+AADMBwBBv/iLAUDQK/4qACD0CL8ZABA1g+8GwGrOIQDgEAAwAAwAA8DS9g+W6NagM9vUSwAAAABJRU5ErkJggg==";

export const PROJECT_LOGO_CONFIG = { images: PROJECT_LOGO_DATA, aliases, generic: GENERIC_PROJECT_LOGO } as const;

export const PROJECT_LOGO_STYLES = `
    .project-logo { display:block; width:28px; height:28px; flex:0 0 28px; object-fit:contain; border-radius:7px; background:#fff; user-select:none; }
    .project-logo.is-generic { padding:5px; background:var(--mist); }
    .custom-select .project-logo { width:22px; height:22px; flex-basis:22px; border-radius:5px; }
`;
