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
  "black-hole": "M2.94 16.23a10 4-25 1 0 18.12-8.46 10 4-25 1 0-18.12 8.46ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
  supernova: "m12 6 1.6 4.4L18 12l-4.4 1.6L12 18l-1.6-4.4L6 12l4.4-1.6L12 6ZM12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  "eye-closed": "M2 12c2.6 2.7 5.9 4 10 4s7.4-1.3 10-4M6 9 4 7m14 2 2-2M10 10 8.5 8m5.5 2L15.5 8",
};
export function Icon({ name }: { name: IconName }) {
  return <svg className="platform-icon-line" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
