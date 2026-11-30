import type { IconName } from "../app/modules.js";

const paths: Record<IconName, string> = {
  home: "m3 10 9-7 9 7v10H3V10Zm6 10v-7h6v7",
  tasks: "M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1",
  settings: "M4 7h16M4 17h16M8 4v6M16 14v6",
  report: "M5 3h10l4 4v14H5V3Zm9 0v5h5M9 12h6M9 16h6",
  calendar: "M4 5h16v16H4V5Zm4-3v6m8-6v6M4 11h16M8 15h2m4 0h2",
  chevron: "m9 5 7 7-7 7",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  theme: "M12 3a9 9 0 1 0 0 18V3Z",
  close: "m6 6 12 12M6 18 18 6",
  lock: "M6 10h12v10H6V10Zm3 0V7a3 3 0 0 1 6 0v3M12 14v2",
  key: "M14 10a5 5 0 1 0-4 4L7 17H4v3H1v-3l9-9M17 7h.01",
  logout: "M10 4H4v16h6M10 12h11m-4-4 4 4-4 4",
  crown: "m3 6 4 4 5-7 5 7 4-4-2 12H5L3 6Zm3 15h12",
  shield: "m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Zm-4 9 3 3 5-6",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2",
  plant: "M12 21v-9M12 16C5 17 3 12 3 7c6 0 9 3 9 9Zm0-4c0-5 3-8 9-8 0 5-3 8-9 8Z",
  devices: "M14 4H3v13h8M1 20h10M15 9h6v12h-6V9Zm2 9h2",
};
export function Icon({ name }: { name: IconName }) {
  return <svg className="platform-icon-line" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
